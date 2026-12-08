import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { SUPPORT_CATEGORIES } from '@/lib/repositories/support.repository';
import { AppError } from '@platform/core/errors';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';

/**
 * POST /api/v1/support/tickets — public support-ticket submission.
 *
 * Rate limits: 5 submissions per 10 minutes per IP (spam protection on top
 * of validation). A honeypot field (`company`) rejects bots outright.
 * On success the response carries the ticket reference + ONE-TIME access
 * token the customer uses for status lookup — email alone never grants
 * access to a ticket.
 *
 * GET /api/v1/support/tickets?ref=PX-SUP-XXXXXX&token=<accessToken>
 * — customer status lookup. Requires BOTH the public reference AND the
 * access token issued at submission (128-bit random). Generic 404 on any
 * mismatch — the response never discloses whether a ref exists.
 */

const CreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  phone: z
    .string()
    .trim()
    .regex(/^[+0-9][0-9\s-]{7,19}$/, 'Phone must be 8–20 digits (may start with +)')
    .optional()
    .or(z.literal('')),
  category: z.enum(SUPPORT_CATEGORIES),
  orderRef: z.string().trim().min(1).max(60).optional().or(z.literal('')),
  subject: z.string().trim().min(4).max(160),
  description: z.string().trim().min(20).max(4000),
  // Honeypot — real users never fill this hidden field.
  company: z.string().max(0).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'support-ticket'), 5, 600);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(new AppError('Request body must be valid JSON.', 'VALIDATION_ERROR', 400));
    }

    const parsed = CreateSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return fail(new AppError(`${issue.path.join('.') || 'body'}: ${issue.message}`, 'VALIDATION_ERROR', 400));
    }
    const body = parsed.data;

    const { row, publicView, rawAccessToken } = await repos.supportTickets.create({
      name: body.name,
      email: body.email,
      phone: body.phone || null,
      category: body.category,
      orderRef: body.orderRef || null,
      subject: body.subject,
      description: body.description,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          ticket: publicView,
          // Shown ONCE — the customer must save it. Not included in any
          // subsequent response or email log. The stored value is a
          // SHA-256 hash; this raw token is the only time it leaves
          // the server.
          accessToken: rawAccessToken,
          statusUrl: `/contact?ref=${encodeURIComponent(row.ticketRef)}`,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return fail(toAppError(err as Error));
  }
}

const LookupSchema = z.object({
  ref: z.string().trim().min(6).max(20),
  token: z.string().trim().regex(/^[0-9a-f]{32}$/i, 'Invalid token'),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'support-lookup'), 20, 300);

    const url = new URL(req.url);
    const parsed = LookupSchema.safeParse({
      ref: url.searchParams.get('ref') ?? '',
      token: url.searchParams.get('token') ?? '',
    });
    if (!parsed.success) {
      return fail(new AppError('Both ticket reference and access token are required.', 'VALIDATION_ERROR', 400));
    }

    const ticket = await repos.supportTickets.findByRefAndToken(
      parsed.data.ref.toUpperCase(),
      parsed.data.token.toLowerCase(),
    );
    if (!ticket) {
      // Generic 404 — never disclose whether the reference exists.
      return fail(new AppError('No ticket found for that reference and access token.', 'NOT_FOUND', 404));
    }
    return ok({ ticket });
  } catch (err) {
    return fail(toAppError(err as Error));
  }
}
