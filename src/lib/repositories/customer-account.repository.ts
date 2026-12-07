import type { CustomerAccount } from '@platform/core/domain';
import type { AuthAdapter } from '@platform/core/interfaces';
import { UnauthorizedError, ValidationError } from '@platform/core/errors';
import { BaseRepository } from './base.repository';

interface CustomerAccountRow {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  clerkId: string | null;
  passwordHash: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function toDomain(row: CustomerAccountRow): CustomerAccount {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone,
    clerkId: row.clerkId ?? null,
    passwordHash: row.passwordHash ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Customer accounts — the consumer side of sign-in.
 *
 * This repository ONLY touches the `CustomerAccount` table. It never reads or
 * writes `User`: the same Google account (same email, same Clerk id) can
 * be a shopkeeper and a customer at the same time, and the two identities
 * must stay independent — a customer sign-in must never link a Clerk id
 * onto an owner row, and must never create or overwrite a `User` row.
 *
 * 2026-12-07 account separation: email + password is now a SECOND customer
 * sign-in path alongside Google. The password lives ONLY here — a
 * shopkeeper's `User.passwordHash` and a customer's
 * `CustomerAccount.passwordHash` are never compared, shared, or migrated
 * between the tables.
 */
export class CustomerAccountRepository extends BaseRepository<CustomerAccountRow> {
  /** Find a customer by email (lowercased before lookup, like users). */
  async findByEmail(email: string): Promise<CustomerAccount | null> {
    const row = await this.findOne({ email: email.toLowerCase() });
    return row ? toDomain(row) : null;
  }

  async findById(id: string): Promise<CustomerAccount | null> {
    const row = await this.findOne({ id });
    return row ? toDomain(row) : null;
  }

  /** Find a customer by their linked Clerk id (`user_…`). */
  async findByClerkId(clerkId: string): Promise<CustomerAccount | null> {
    const row = await this.findOne({ clerkId });
    return row ? toDomain(row) : null;
  }

  async create(input: {
    email: string;
    name?: string | null;
    phone?: string | null;
    clerkId?: string | null;
    passwordHash?: string | null;
  }): Promise<CustomerAccount> {
    const row = await this.insertOne({
      id: crypto.randomUUID(),
      email: input.email.toLowerCase(),
      name: input.name ?? null,
      phone: input.phone ?? null,
      clerkId: input.clerkId ?? null,
      passwordHash: input.passwordHash ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as CustomerAccountRow);
    return toDomain(row);
  }

  /**
   * Create a customer account with an email + password (the consumer
   * signup path). Hashes the password with the same AuthAdapter the
   * shopkeeper flow uses — the HASH ALGORITHM is shared, the IDENTITY
   * TABLE is not.
   *
   * Throws ValidationError when the email already exists as a customer
   * account — the caller surfaces a "you already have an account" sign-in
   * hint instead of a raw unique-constraint error.
   */
  async createWithPassword(
    input: { email: string; password: string; name?: string | null; phone?: string | null },
    auth: AuthAdapter,
  ): Promise<CustomerAccount> {
    const existing = await this.findByEmail(input.email);
    if (existing) {
      throw new ValidationError(
        'An account with this email already exists. Sign in instead, or use Google.',
      );
    }
    const passwordHash = await auth.hashPassword(input.password);
    return this.create({ ...input, passwordHash });
  }

  /**
   * Verify customer email + password credentials (the consumer login
   * path). FAIL-CLOSED on Google-only accounts (passwordHash null):
   * the same clear "Invalid email or password" the shopkeeper flow
   * uses — no account-existence oracle, no cross-table fallback to
   * shopkeeper `User` rows (the whole point of account separation).
   */
  async verifyCredentials(
    email: string,
    password: string,
    auth: AuthAdapter,
  ): Promise<CustomerAccount> {
    const customer = await this.findByEmail(email);
    if (!customer || !customer.passwordHash) {
      throw new UnauthorizedError('Invalid email or password');
    }
    const ok = await auth.verifyPassword(password, customer.passwordHash);
    if (!ok) throw new UnauthorizedError('Invalid email or password');
    return customer;
  }

  async update(id: string, patch: Partial<CustomerAccount>): Promise<CustomerAccount> {
    const [updated] = await this.updateWhere({ id }, patch as Partial<CustomerAccountRow>);
    if (!updated) throw new Error(`Customer ${id} not found`);
    return toDomain(updated);
  }
}
