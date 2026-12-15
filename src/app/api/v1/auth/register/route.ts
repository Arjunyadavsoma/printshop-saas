import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import {
  AppError,
  ValidationError,
  UnauthorizedError,
} from '@platform/core/errors';
import { createDefaultPricingConfig } from '@platform/core/domain';
import { UpiIdSchema, ShopSlugSchema, IndianPhoneSchema } from '@platform/utils';
import { isUniqueConstraintError } from '@/lib/db/is-unique-constraint-error';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { setRefreshCookie } from '@/lib/auth/refresh-cookie';

/**
 * POST /api/v1/auth/register
 *
 * Combined shop + owner onboarding endpoint: creates a User (role='owner')
 * AND a Shop in one call. The shop is provisioned with default pricing, the
 * chosen UPI id, and an empty (in-memory) payment-credentials blob — the
 * owner can add real credentials later from the settings page.
 *
 * Idempotent on email: if a user already exists with this email, we reject
 * with a 409 (the client offers a "log in instead" link).
 *
 * H10 fix:
 *   1. Reserved slugs (admin, api, shop, login, …) are rejected before any
 *      DB write — previously a malicious shopkeeper could register the slug
 *      `admin` or `api` and effectively squat a reserved route namespace,
 *      causing path-confusion attacks against the platform's own pages.
 *   2. The user + shop creation is wrapped in a try/catch that detects
 *      Prisma P2002 / PostgreSQL 23505 unique-constraint violations and
 *      returns 409 Conflict instead of 500 — closing the TOCTOU race where
 *      two concurrent registrations for the same email/slug both passed the
 *      pre-flight uniqueness check and then one of them failed with an
 *      unhandled 500. The DB UNIQUE index is the authoritative guard; the
 *      pre-flight check is just a friendly UX fast-path.
 */

const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'shop',
  'shops',
  'login',
  'register',
  'auth',
  'sw',
  '_next',
  // duplicate entries above are de-duped by the Set; listed explicitly per
  // the audit's request so reviewers can grep each reserved token.
]);

const RegisterSchema = z
  .object({
    // Account — REQUIRED for the anonymous (email+password) path, but
    // OPTIONAL for the authenticated finish-setup path (a Google sign-in
    // that created an owner row with no shop: the caller already holds a
    // valid owner JWT, so there is nothing to register — only the shop
    // remains). The anonymous path re-validates their presence below.
    email: z.string().email().optional(),
    password: z.string().min(8).max(200).optional(), // BE-002: strength checked below (schema floor kept for legacy parsing)
    // Used in BOTH paths: the Google-created owner row has name=null and
    // phone='' (the Clerk exchange only carries email), so the finish
    // setup wizard collects them here and the route patches the user.
    phone: IndianPhoneSchema,
    name: z.string().min(1).max(120),
  // Business
  shopName: z.string().min(1).max(120),
  slug: ShopSlugSchema,
  description: z.string().max(2000).optional().default(''),
  upiId: UpiIdSchema,
  address: z.string().max(300).default(''),
  // Optional shop location — never required at registration. A supplied
  // PIN must be a valid Indian PIN; coordinates are range-checked and
  // saved unverified (only the Settings map lookup verifies a location).
  city: z.string().max(100).optional().default(''),
  state: z.string().max(100).optional().default(''),
  pincode: z
    .string()
    .max(10)
    .optional()
    .default('')
    .refine((v) => v === '' || /^[1-9][0-9]{5}$/.test(v.trim()), {
      message: 'Enter a 6-digit PIN code starting with 1–9.',
    }),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  // Services — list of strings (bw, color, scan, laminate, binding, photo, document)
  services: z.array(z.string().max(40)).max(20).default([]),
  // Payment method customization (shopkeeper selects during registration)
  paymentMethods: z.enum(['upi', 'cash', 'both', 'split']).default('both'),
  // Pamphlet / cover sheet feature.
  // M1 fix: hard-reject `pamphletEnabled: true` at registration too (the
  // PATCH /shops/me route has the same guard). The pricing engine never
  // bills for the pamphlet, so allowing it to be enabled would configure
  // a surcharge that customers are never charged — a ledger mismatch.
  // Use a refine() that fires ONLY when the caller explicitly passes
  // `true`; the default `false` is unaffected.
  pamphletEnabled: z.boolean().refine(
    (v) => v === false,
    { message: 'The pamphlet / cover-sheet feature is not yet billed at checkout. Leave pamphletEnabled disabled.' },
  ).default(false),
  pamphletPricePaise: z.number().int().min(0).max(100000).default(0),
  pamphletName: z.string().max(100).nullable().optional(),
  });
// NOTE: email/password optionality is resolved PER-PATH inside POST:
//   - Authenticated finish-setup (a valid owner Bearer JWT): email and
//     password are IGNORED — the owner row already exists, only the shop
//     is created.
//   - Anonymous registration: both are REQUIRED (checked manually after
//     the auth probe so the error is a clean VALIDATION_ERROR, never a
//     user row with a null email).

const ALLOWED_SERVICES = new Set([
  'bw_print', 'color_print', 'a3_print', 'scan', 'laminate',
  'binding', 'photo_print', 'document_print', 'id_card', 'passport_photo',
]);

function slugify(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Interim guard (mirrors PATCH /api/v1/shops/me): until the location
 * columns land in the database, Prisma rejects writes mentioning them
 * with "Unknown argument `latitude`…". */
function isUnknownLocationArgError(cause: unknown): boolean {
  const msg = cause instanceof Error ? cause.message : String(cause ?? '');
  return ['fullAddress', 'city', 'state', 'pincode', 'latitude', 'longitude', 'locationVerified', 'locationUpdatedAt']
    .some((f) => msg.includes(`Unknown argument \`${f}\``));
}

/** Returns true if the slug is reserved (cannot be registered as a shop URL). */
function isReservedSlug(slug: string): boolean {
  // Compare against the bare slug AND against the slug stripped of any
  // leading/trailing hyphens — `admin`, `-admin-`, `admin-` should all be
  // blocked. The slug already passed ShopSlugSchema (lowercase + alnum +
  // hyphens, 2-60 chars) so we don't need to normalise case here.
  const normalised = slug.replace(/^-+|-+$/g, '');
  if (RESERVED_SLUGS.has(slug) || RESERVED_SLUGS.has(normalised)) return true;
  // Also block any slug that STARTS with a reserved prefix followed by a
  // hyphen (e.g. `admin-shop`, `api-v2`) — these would still shadow the
  // platform's own routes under Next.js' catch-all matching.
  for (const reserved of RESERVED_SLUGS) {
    if (slug.startsWith(`${reserved}-`) || slug.startsWith(`${reserved}_`)) {
      return true;
    }
  }
  return false;
}

/** Map a P2002 / 23505 unique violation to a 409 response. Inspects the
 * Prisma `meta.target` field (when available) to decide whether the
 * duplicate was on `email` or `slug` so the client can show a targeted
 * "this email is already registered" or "this URL is taken" message. */
function conflictResponse(cause: unknown): NextResponse {
  let code = 'CONFLICT';
  let message = 'An account with this email or shop URL already exists. Try logging in instead.';
  if (cause && typeof cause === 'object') {
    const meta = (cause as { meta?: { target?: string[] } }).meta;
    const target = meta?.target;
    if (Array.isArray(target)) {
      if (target.includes('email')) {
        code = 'EMAIL_TAKEN';
        message = 'An account with this email already exists. Try logging in instead.';
      } else if (target.includes('slug')) {
        code = 'SLUG_TAKEN';
        message = 'This shop URL is already in use. Pick a different slug.';
      }
    }
  }
  return NextResponse.json(
    { success: false, error: { code, message } },
    { status: 409 },
  );
}

/**
 * Authenticated finish-setup path (Google sign-in UX fix, 2026-12-05).
 *
 * Creates the shop for an EXISTING shopless owner (the row the Clerk
 * exchange created on first Google sign-in). Mirrors the anonymous
 * path's hardening — reserved-slug rejection, slug uniqueness, TOCTOU
 * unique-constraint mapping, the location-column fallback, default
 * price-rule seeding, audit log — but never creates or authenticates a
 * user: the caller's Bearer JWT already proved who they are.
 *
 * Also patches name/phone onto the owner row: the Clerk exchange only
 * carries email (name=null, phone=''), so the finish-setup wizard
 * collects them here.
 */
async function createShopForOwner(
  owner: { id: string; email: string },
  body: z.infer<typeof RegisterSchema>,
  container: ReturnType<typeof getContainer>,
  req: NextRequest,
): Promise<NextResponse> {
  const unknown = body.services.filter((s) => !ALLOWED_SERVICES.has(s));
  if (unknown.length > 0) {
    throw new ValidationError(`Unknown service: ${unknown.join(', ')}`);
  }
  const hasLat = body.latitude !== undefined && body.latitude !== null;
  const hasLng = body.longitude !== undefined && body.longitude !== null;
  if (hasLat !== hasLng) {
    throw new ValidationError('Enter both latitude and longitude, or neither.');
  }
  if (isReservedSlug(body.slug)) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'SLUG_RESERVED',
          message: `The URL "/${body.slug}" is reserved and cannot be registered. Pick a different slug.`,
        },
      },
      { status: 409 },
    );
  }
  const existingShop = await repos.shops.findBySlug(body.slug);
  if (existingShop) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'SLUG_TAKEN',
          message: `The shop URL "/${body.slug}" is already in use. Pick a different slug.`,
        },
      },
      { status: 409 },
    );
  }

  // Patch the profile fields the Clerk exchange could not carry.
  await repos.users.update(owner.id, {
    name: body.name,
    phone: body.phone.replace(/[\s-]/g, ''),
  });

  let shop;
  try {
    const pricingConfig = createDefaultPricingConfig();
    const servicesJson = JSON.stringify(body.services);
    const hasLocation = Boolean(body.city || body.state || body.pincode || hasLat || hasLng);
    const locationFields = hasLocation
      ? {
          fullAddress: body.address || null,
          city: body.city || null,
          state: body.state || null,
          pincode: body.pincode || null,
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
          locationVerified: false,
          locationUpdatedAt: new Date(),
        }
      : {};
    const shopInput = {
      id: crypto.randomUUID(),
      name: body.shopName,
      slug: body.slug,
      ownerUserId: owner.id,
      upiId: body.upiId,
      paymentProvider: 'googlepay',
      paymentCredentials: {},
      pricingConfig,
      address: body.address,
      phone: body.phone.replace(/[\s-]/g, ''),
      timezone: 'Asia/Kolkata',
      isActive: true,
      subscriptionTier: 'free',
      subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      description: body.description || null,
      businessHours: null,
      logoUrl: null,
      upiQrStorageKey: null,
      servicesJson,
      paymentPhone: null,
      paymentInstructions: null,
      cashOnPickup: body.paymentMethods === 'cash' || body.paymentMethods === 'both' || body.paymentMethods === 'split',
      paymentMethods: body.paymentMethods,
      pamphletEnabled: body.pamphletEnabled,
      pamphletPricePaise: body.pamphletPricePaise,
      pamphletName: body.pamphletName ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const createShop = (withLocation: boolean) =>
      repos.shops.create({
        ...shopInput,
        ...(withLocation ? locationFields : {}),
      } as Parameters<typeof repos.shops.create>[0]);
    try {
      shop = await createShop(hasLocation);
    } catch (cause) {
      if (hasLocation && isUnknownLocationArgError(cause)) {
        console.warn('[register:finish] location columns not yet migrated — creating shop without location');
        shop = await createShop(false);
      } else {
        throw cause;
      }
    }
  } catch (cause) {
    if (isUniqueConstraintError(cause)) {
      return conflictResponse(cause);
    }
    throw cause;
  }

  // Back-link owner → shop.
  await repos.users.update(owner.id, { shopId: shop.id });

  // Default A4 price rules (same seed + rationale as the anonymous path —
  // a shop without rules falls into the quote fallback + missing-rule
  // banner on every customer order).
  try {
    const db = container.db;
    const now = new Date();
    const defaultRules = [
      { paperSize: 'A4', colorMode: 'BW', sides: 'SINGLE', perPagePaise: 200 },
      { paperSize: 'A4', colorMode: 'BW', sides: 'DOUBLE', perPagePaise: 180 },
      { paperSize: 'A4', colorMode: 'COLOR', sides: 'SINGLE', perPagePaise: 1000 },
      { paperSize: 'A4', colorMode: 'COLOR', sides: 'DOUBLE', perPagePaise: 900 },
    ];
    for (const r of defaultRules) {
      await db.insert('priceRule', {
        id: crypto.randomUUID(),
        shopId: shop.id,
        paperSize: r.paperSize,
        paperType: 'PLAIN',
        colorMode: r.colorMode,
        sides: r.sides,
        slabs: [{ minPages: 1, perPagePaise: r.perPagePaise }], // object array — NOT JSON.stringify: the column is Prisma Json (jsonb); a pre-stringified string is stored as a JSON *string* (double-encoded) and every reader (pricing board, quote engine's rule.slabs[0]) then sees a string — the 2026-12-12 production NaN/"ruleMissing" defect. Matches the seed's object-array form exactly.
        active: true,
        effectiveFrom: now,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (seedErr) {
    console.warn('[register:finish] could not seed default price rules (non-blocking):', seedErr instanceof Error ? seedErr.message : seedErr);
  }

  await repos.audit.log({
    shopId: shop.id,
    userId: owner.id,
    action: 'shop.create',
    entityType: 'shop',
    entityId: shop.id,
    metadata: { source: 'google_finish_setup', slug: shop.slug, services: body.services },
    ip: req.headers.get('x-forwarded-for') ?? null,
  });

  const access = await container.auth.issueAccessToken({
    id: owner.id,
    shopId: shop.id,
    role: 'owner',
  });
  const refresh = await container.auth.issueRefreshToken({
    id: owner.id,
    shopId: shop.id,
    role: 'owner',
  });

  return ok({
    accessToken: access.token,
    refreshToken: refresh.token,
    expiresIn: access.claims.exp - access.claims.iat,
    user: { id: owner.id, email: owner.email, role: 'owner', shopId: shop.id },
    shop: {
      id: shop.id,
      name: shop.name,
      slug: shop.slug,
    },
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'register'), 5, 60);
    const body = RegisterSchema.parse(await req.json());

    // ── Path selection: authenticated finish-setup vs anonymous ──
    // Google-sign-in UX fix (2026-12-05): a first-time Google shopkeeper
    // gets an owner row with shopId=null (clerk-session exchange) and is
    // sent to /shop/register?mode=finish. Their browser already holds a
    // valid owner JWT, so this route supports an AUTHENTICATED path:
    // create ONLY the shop for that owner (no second account, no
    // password) and patch name/phone onto the existing row. A valid
    // owner token on a user who ALREADY has a shop is rejected — this
    // endpoint is registration, not shop cloning (use the normal
    // dashboard for that shop).
    const container = getContainer();
    const authHeader = req.headers.get('authorization') ?? '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (bearer) {
      const claims = await container.auth.verifyAccessToken(bearer);
      if (!claims) {
        return fail(new UnauthorizedError('Your session has expired — sign in with Google again.'));
      }
      const authedUser = await repos.users.findById(claims.sub);
      if (!authedUser) {
        return fail(new UnauthorizedError('Account not found — register with email and password instead.'));
      }
      if (authedUser.shopId) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: 'SHOP_EXISTS',
              message: 'This account already has a shop. Open the dashboard to manage it.',
            },
          },
          { status: 409 },
        );
      }
      // Authenticated finish-setup: fall through to the SHARED shop
      // creation below with `owner = authedUser` — skip every anonymous
      // account-creation concern (email uniqueness, password, user row).
      return await createShopForOwner(authedUser, body, container, req);
    }

    // ── Anonymous path: email + password are REQUIRED here. ──
    if (!body.email || !body.password) {
      throw new ValidationError('Email and password are required to register a new account.');
    }

    // BE-002: server-side password policy (min 10 chars, 2 character
    // classes, common/breached list) — `password123` and its friends are
    // rejected at registration, not discovered after a takeover.
    {
      const policy = validatePasswordStrength(body.password);
      if (!policy.ok) throw new ValidationError(policy.reason ?? 'Password does not meet the policy.');
    }

    // H-2 fix: normalise the email to lowercase before any lookup or
    // insert. The user repository ALSO lowercases on create/findByEmail
    // (defense-in-depth), but lowercasing here ensures the audit log,
    // the response body, and the email-taken check all see the canonical
    // form — so a user who registers as `User@Example.com` and later
    // tries to log in as `user@example.com` succeeds.
    body.email = body.email.toLowerCase();

    // Validate service keys against the allowlist.
    const unknown = body.services.filter((s) => !ALLOWED_SERVICES.has(s));
    if (unknown.length > 0) {
      throw new ValidationError(`Unknown service: ${unknown.join(', ')}`);
    }

    // Location pair check: a lone latitude or longitude is not a location.
    const hasLat = body.latitude !== undefined && body.latitude !== null;
    const hasLng = body.longitude !== undefined && body.longitude !== null;
    if (hasLat !== hasLng) {
      throw new ValidationError('Enter both latitude and longitude, or neither.');
    }

    // H10 fix: reject reserved slugs BEFORE any DB query — `admin`, `api`,
    // `shop`, `login`, etc. must never be registrable. The shopkeeper
    // would otherwise be able to create a shop at `/shops/admin` that
    // shadows the platform's own admin routes.
    if (isReservedSlug(body.slug)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'SLUG_RESERVED',
            message: `The URL "/${body.slug}" is reserved and cannot be registered. Pick a different slug.`,
          },
        },
        { status: 409 },
      );
    }

    // Email uniqueness — try login-style lookup; if found, 409.
    const existingUser = await repos.users.findByEmail(body.email);
    if (existingUser) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'EMAIL_TAKEN',
            message: 'An account with this email already exists. Try logging in instead.',
          },
        },
        { status: 409 },
      );
    }

    // Slug uniqueness.
    const existingShop = await repos.shops.findBySlug(body.slug);
    if (existingShop) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'SLUG_TAKEN',
            message: `The shop URL "/${body.slug}" is already in use. Pick a different slug.`,
          },
        },
        { status: 409 },
      );
    }

    // (container was already initialised at the top of POST — the auth
    // probe needs it before this point.)
    // H10 fix: wrap the user + shop creation in a try/catch that detects
    // Prisma P2002 / PostgreSQL 23505 unique-constraint violations. This
    // closes the TOCTOU race: two concurrent registrations for the same
    // email or slug BOTH pass the pre-flight check above, then ONE of them
    // hits the DB UNIQUE index and throws. Previously that surfaced as a
    // 500 InternalServerError; now it's a clean 409 Conflict.
    let owner;
    let shop;
    try {
      owner = await repos.users.create(
        {
          email: body.email,
          phone: body.phone,
          password: body.password,
          role: 'owner',
          shopId: null, // set after the shop row is inserted
        },
        container.auth,
      );

      const pricingConfig = createDefaultPricingConfig();
      const servicesJson = JSON.stringify(body.services);
      // Optional location, saved unverified (typed coordinates are never
      // "verified" — only the Settings map lookup verifies a location).
      const hasLocation = Boolean(
        body.city || body.state || body.pincode || hasLat || hasLng,
      );
      const locationFields = hasLocation
        ? {
            fullAddress: body.address || null,
            city: body.city || null,
            state: body.state || null,
            pincode: body.pincode || null,
            latitude: body.latitude ?? null,
            longitude: body.longitude ?? null,
            locationVerified: false,
            locationUpdatedAt: new Date(),
          }
        : {};
      const shopInput = {
        id: crypto.randomUUID(),
        name: body.shopName,
        slug: body.slug,
        ownerUserId: owner.id,
        upiId: body.upiId,
        // Dev-fallback credentials — empty JSON object string. The encryption
        // boundary in the repository treats {} as "no creds yet"; the
        // shopkeeper adds real ones via /shop/settings later.
        paymentProvider: 'googlepay',
        paymentCredentials: {},
        pricingConfig,
        address: body.address,
        phone: body.phone,
        timezone: 'Asia/Kolkata',
        isActive: true,
        subscriptionTier: 'free',
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        description: body.description || null,
        businessHours: null,
        logoUrl: null,
        upiQrStorageKey: null,
        servicesJson,
        paymentPhone: null,
        paymentInstructions: null,
        cashOnPickup: body.paymentMethods === 'cash' || body.paymentMethods === 'both' || body.paymentMethods === 'split',
        paymentMethods: body.paymentMethods,
        pamphletEnabled: body.pamphletEnabled,
        pamphletPricePaise: body.pamphletPricePaise,
        pamphletName: body.pamphletName ?? null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const createShop = (withLocation: boolean) =>
        repos.shops.create({
          ...shopInput,
          ...(withLocation ? locationFields : {}),
        } as Parameters<typeof repos.shops.create>[0]);
      try {
        shop = await createShop(hasLocation);
      } catch (cause) {
        // Interim (PR #6 regression guard): if the location columns are
        // not migrated yet, create the shop WITHOUT the location rather
        // than failing registration with a 500. The shopkeeper can add
        // the location later from Settings. Remove once the migration
        // is applied.
        if (hasLocation && isUnknownLocationArgError(cause)) {
          console.warn('[register] location columns not yet migrated — creating shop without location');
          shop = await createShop(false);
        } else {
          throw cause;
        }
      }
    } catch (cause) {
      if (isUniqueConstraintError(cause)) {
        // The DB UNIQUE index caught a race the pre-flight check missed.
        return conflictResponse(cause);
      }
      // Non-unique-constraint error — best-effort cleanup first: if we
      // created the owner row but the shop insert failed, delete the
      // orphan user so a retry does not hit EMAIL_TAKEN for a shop that
      // was never created. Then propagate to the outer catch, which
      // surfaces a generic 500 envelope.
      if (owner) {
        try {
          await repos.users.deleteById(owner.id);
        } catch {
          // Cleanup is best-effort — the original error is the one to report.
        }
      }
      throw cause;
    }

    // Back-link owner → shop.
    await repos.users.update(owner.id, { shopId: shop.id });

    // Defect-7/8 fix (Feature 6): seed default A4 price rules at
    // registration. Previously registration created ZERO PriceRule rows,
    // so EVERY self-registered shop fell into the quote fallback path:
    //   - customers saw "Estimated price — some pricing rules are missing"
    //     on every order (the quote engine marks ruleMissing);
    //   - the min-order clamp (₹5) fired invisibly on small orders;
    //   - the duplex selector never rendered because supportsDuplex
    //     derives from the presence of a DOUBLE-sided price rule.
    // The defaults mirror the seed shops (A4 BW SINGLE ₹2 / DOUBLE ₹1.80,
    // A4 COLOR SINGLE ₹10 / DOUBLE ₹9) — the shopkeeper can adjust them in
    // /shop/settings. Best-effort: a rule-seed failure must never block
    // registration; the fallback path still exists.
    try {
      const db = container.db;
      const now = new Date();
      const defaultRules = [
        { paperSize: 'A4', colorMode: 'BW', sides: 'SINGLE', perPagePaise: 200 },
        { paperSize: 'A4', colorMode: 'BW', sides: 'DOUBLE', perPagePaise: 180 },
        { paperSize: 'A4', colorMode: 'COLOR', sides: 'SINGLE', perPagePaise: 1000 },
        { paperSize: 'A4', colorMode: 'COLOR', sides: 'DOUBLE', perPagePaise: 900 },
      ];
      for (const r of defaultRules) {
        await db.insert('priceRule', {
          id: crypto.randomUUID(),
          shopId: shop.id,
          paperSize: r.paperSize,
          paperType: 'PLAIN',
          colorMode: r.colorMode,
          sides: r.sides,
          slabs: [{ minPages: 1, perPagePaise: r.perPagePaise }], // object array — NOT JSON.stringify: the column is Prisma Json (jsonb); a pre-stringified string is stored as a JSON *string* (double-encoded) and every reader (pricing board, quote engine's rule.slabs[0]) then sees a string — the 2026-12-12 production NaN/"ruleMissing" defect. Matches the seed's object-array form exactly.
          active: true,
          effectiveFrom: now,
          createdAt: now,
          updatedAt: now,
        });
      }
    } catch (seedErr) {
      console.warn('[register] could not seed default price rules (non-blocking):', seedErr instanceof Error ? seedErr.message : seedErr);
    }

    await repos.audit.log({
      shopId: shop.id,
      userId: owner.id,
      action: 'shop.create',
      entityType: 'shop',
      entityId: shop.id,
      metadata: { source: 'self_register', slug: shop.slug, services: body.services },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    // Issue tokens immediately — the client stores them and navigates to
    // /shop/dashboard without an extra round-trip.
    const access = await container.auth.issueAccessToken({
      id: owner.id,
      shopId: shop.id,
      role: 'owner',
    });
    const refresh = await container.auth.issueRefreshToken({
      id: owner.id,
      shopId: shop.id,
      role: 'owner',
    });

    return setRefreshCookie(ok({
      accessToken: access.token,
      refreshToken: refresh.token,
      expiresIn: access.claims.exp - access.claims.iat,
      user: { id: owner.id, email: owner.email, role: 'owner', shopId: shop.id },
      shop: {
        id: shop.id,
        name: shop.name,
        slug: shop.slug,
      },
    }), refresh.token);
  } catch (cause) {
    // A server misconfiguration (e.g. a bad PAYMENT_ENCRYPTION_KEY) must
    // not surface as a generic "Internal server error" — tell the customer
    // the setup is temporarily unavailable instead of hiding the reason
    // behind a 500. The UI renders error.message verbatim.
    if (cause instanceof Error && /PAYMENT_ENCRYPTION_KEY/.test(cause.message)) {
      console.error('[register] FAILED: server misconfiguration — PAYMENT_ENCRYPTION_KEY invalid');
      return fail(new AppError('Shop setup is temporarily unavailable — please try again later.', 'SERVER_MISCONFIG', 503));
    }
    // Log the FULL error server-side so it shows in Vercel logs — the
    // toAppError envelope strips details from the client response.
    console.error('[register] FAILED:', cause instanceof Error ? cause.message : String(cause));
    if (cause instanceof Error && cause.stack) {
      console.error('[register] stack:', cause.stack.split('\n').slice(0, 5).join('\n'));
    }
    return fail(toAppError(cause));
  }
}

/**
 * GET /api/v1/auth/register/check-slug?slug=foo
 *
 * Lightweight uniqueness probe — used by the registration wizard's "slug"
 * field to show inline availability as the user types.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'slug-check'), 30, 60);
    const slugRaw = req.nextUrl.searchParams.get('slug') ?? '';
    const parsed = ShopSlugSchema.safeParse(slugRaw);
    if (!parsed.success) {
      return ok({ available: false, reason: 'invalid' });
    }
    const slug = parsed.data;
    // H10 fix: also reject reserved slugs from the inline check — the
    // client should show "reserved" immediately, not let the user submit
    // and get a 409 from the POST.
    if (isReservedSlug(slug)) {
      return ok({ available: false, reason: 'reserved', slug });
    }
    const taken = await repos.shops.findBySlug(slug);
    if (taken) {
      return ok({ available: false, reason: 'taken', slug });
    }
    return ok({ available: true, slug });
  } catch (cause) {
    // Avoid leaking auth errors — the probe is public.
    if (cause instanceof UnauthorizedError) {
      return ok({ available: false, reason: 'error' });
    }
    return fail(toAppError(cause));
  }
}
