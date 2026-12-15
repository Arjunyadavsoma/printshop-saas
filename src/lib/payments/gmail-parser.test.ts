/**
 * Gmail bank-alert parser tests (blueprint Phase 13 [SPEC]).
 *
 * The parser is the first half of the auto-confirm safety chain: it must
 * never produce a WRONG amount, UTR, or VPA — ambiguity returns null and
 * the evidence routes to manual review. These fixtures model real Indian
 * bank / UPI credit notification shapes (with their actual messiness:
 * labelled and bare UTRs, Rs./INR/₹ amounts, Indian digit grouping, VPA
 * label variants) plus the spoof/debit/duplicate classes that must NOT
 * parse as confirmable.
 */
import { describe, it, expect } from 'vitest';
import {
  parseAmountPaise,
  parseUtr,
  parseReceivingVpa,
  parseSender,
  looksLikeCredit,
  parsePaymentAlert,
  allowedSenders,
  parseAuthenticationResults,
  authenticationPassesForAutoConfirm,
} from './gmail-parser';

describe('parseAmountPaise', () => {
  it('parses Rs. with decimals into integer paise', () => {
    expect(parseAmountPaise('Rs. 123.50 credited')).toBe(12350);
  });
  it('parses INR without decimals', () => {
    expect(parseAmountPaise('INR 99 towards')).toBe(9900);
  });
  it('parses ₹ with Indian digit grouping', () => {
    expect(parseAmountPaise('₹1,234.50')).toBe(123450);
  });
  it('parses "Amount: Rs 45" labelled form', () => {
    expect(parseAmountPaise('Amount: Rs 45.00')).toBe(4500);
  });
  it('returns null when no amount present', () => {
    expect(parseAmountPaise('Your transaction is complete.')).toBeNull();
  });
  it('returns null for zero / negative matches', () => {
    expect(parseAmountPaise('Rs. 0')).toBeNull();
  });
});

describe('parseUtr', () => {
  it('parses a labelled UPI ref no', () => {
    expect(parseUtr('UPI Ref No 412345678901')).toBe('412345678901');
  });
  it('parses UTR/NNN label', () => {
    expect(parseUtr('UTR/123456789012 credited')).toBe('123456789012');
  });
  it('parses RRN with colon', () => {
    expect(parseUtr('RRN : 987654321098')).toBe('987654321098');
  });
  it('parses a bare sole 12-digit run', () => {
    expect(parseUtr(' credited to account 412345678901 ')).toBe('412345678901');
  });
  it('returns null when two distinct bare 12-digit numbers are ambiguous', () => {
    // No label marks either number as the reference — both are equally
    // candidates, so the parser must refuse to guess (manual review).
    expect(parseUtr('account 412345678901 see also 912345678901')).toBeNull();
  });
  it('returns null for 10-digit numbers (mobile numbers are not UTRs)', () => {
    expect(parseUtr('contact 9876543210 for help')).toBeNull();
  });
});

describe('parseReceivingVpa', () => {
  it('parses Payee VPA label', () => {
    expect(parseReceivingVpa('Payee VPA: arjunprints@paytm')).toBe('arjunprints@paytm');
  });
  it('parses "credited ... via xyz@ybl"', () => {
    expect(parseReceivingVpa('credited to your account via 9876543210@ybl')).toBe('9876543210@ybl');
  });
  it('parses @okicici handle', () => {
    expect(parseReceivingVpa('sent to arjunprints@okicici')).toBe('arjunprints@okicici');
  });
  it('returns null when no VPA present', () => {
    expect(parseReceivingVpa('credited to your account')).toBeNull();
  });
  it('lowercases the parsed VPA', () => {
    expect(parseReceivingVpa('Payee VPA: ArjunPrints@Paytm')).toBe('arjunprints@paytm');
  });
});

describe('parseSender', () => {
  it('extracts the address from a display-name header', () => {
    expect(parseSender('"HDFC Bank" <alerts@hdfcbank.com>')).toBe('alerts@hdfcbank.com');
  });
  it('lowercases a bare address', () => {
    expect(parseSender('No-Reply@Paytm.com')).toBe('no-reply@paytm.com');
  });
});

describe('looksLikeCredit', () => {
  it('classifies credit phrasing', () => {
    expect(looksLikeCredit('Rs. 100 credited to your account')).toBe(true);
  });
  it('classifies debit phrasing as NOT credit', () => {
    expect(looksLikeCredit('Rs. 100 debited from your account')).toBe(false);
  });
  it('classifies failed transactions as NOT credit', () => {
    expect(looksLikeCredit('Your UPI payment of Rs. 100 failed')).toBe(false);
  });
});

describe('parsePaymentAlert — end-to-end fixtures', () => {
  const realHdfcBody = `Dear Customer,
  Rs. 85.00 credited to a/c XX1234 on 01-12-26 by UPI Ref No 412345678901.
  Payee VPA: arjunprints@ybl`;

  it('parses a real-shaped credit alert completely', () => {
    const alert = parsePaymentAlert({
      messageId: 'msg-1',
      from: '"HDFC Bank" <alerts@hdfcbank.com>',
      internalDate: Date.now(),
      bodyText: realHdfcBody,
    });
    expect(alert.amountPaise).toBe(8500);
    expect(alert.utr).toBe('412345678901');
    expect(alert.receivingVpa).toBe('arjunprints@ybl');
    expect(alert.isCredit).toBe(true);
    expect(alert.sender).toBe('alerts@hdfcbank.com');
  });

  it('a debit notification parses with isCredit=false (never auto-confirmable)', () => {
    const alert = parsePaymentAlert({
      messageId: 'msg-2',
      from: '"HDFC Bank" <alerts@hdfcbank.com>',
      internalDate: Date.now(),
      bodyText: 'Rs. 85.00 debited from a/c XX1234 UPI Ref No 412345678902',
    });
    expect(alert.isCredit).toBe(false);
  });

  it('a spoofed sender is parsed but not allowlisted', () => {
    const alert = parsePaymentAlert({
      messageId: 'msg-3',
      from: '"HDFC Bank" <alerts@hdfc-bank.net>',
      internalDate: Date.now(),
      bodyText: realHdfcBody,
    });
    expect(allowedSenders().has(alert.sender)).toBe(false);
  });

  it('ambiguous UTR parses to null (routes to manual review)', () => {
    const alert = parsePaymentAlert({
      messageId: 'msg-4',
      from: '"Paytm" <no-reply@paytm.com>',
      internalDate: Date.now(),
      bodyText: 'Rs. 120.00 received refs 412345678901 / 912345678901',
    });
    expect(alert.utr).toBeNull();
  });
});

// ── BE-024: Authentication-Results gate ──────────────────────────────────
// The sender allowlist only proves the From DISPLAY value (sender-
// controlled). The SPF/DKIM/DMARC verdicts Gmail's receiving MX stamps in
// the Authentication-Results header are the actual proof of origin —
// auto-confirm now requires spf=pass AND dkim=pass (dmarc=pass when
// reported). Spoofed-sender test mail → manual review, never auto-pay.
describe('parseAuthenticationResults (BE-024 gate)', () => {
  it('parses a full pass verdict from a real Gmail Authentication-Results header', () => {
    const header =
      'mx.google.com spf=pass (sender IP is 209.85.220.41) ' +
      'smtp.mailfrom=paytm.com; dkim=pass header.d=paytm.com header.s=20240601; ' +
      'dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=paytm.com';
    const r = parseAuthenticationResults(header);
    expect(r).toEqual({ spf: 'pass', dkim: 'pass', dmarc: 'pass' });
    expect(authenticationPassesForAutoConfirm(r)).toBe(true);
  });

  it('a spoofed mail (spf=fail, no dkim) never passes the gate', () => {
    const header =
      'mx.google.com spf=fail (domain of xy@gmail.com does not designate IP) ' +
      'smtp.mailfrom=gmail.com';
    const r = parseAuthenticationResults(header);
    expect(r.spf).toBe('fail');
    expect(r.dkim).toBe('missing');
    expect(authenticationPassesForAutoConfirm(r)).toBe(false);
  });

  it('a missing/absent header is missing everywhere → gate closed', () => {
    const r = parseAuthenticationResults(undefined);
    expect(r).toEqual({ spf: 'missing', dkim: 'missing', dmarc: 'missing' });
    expect(authenticationPassesForAutoConfirm(r)).toBe(false);
  });

  it('softfail SPF is a fail for gating purposes', () => {
    const header =
      'mx.google.com spf=softfail (domain of transitioning sender) ' +
      'smtp.mailfrom=bank.example; dkim=pass header.d=bank.example';
    const r = parseAuthenticationResults(header);
    expect(r.spf).toBe('fail');
    expect(authenticationPassesForAutoConfirm(r)).toBe(false);
  });

  it('dmarc=fail blocks even when spf+dkim pass (misalignment)', () => {
    const header =
      'mx.google.com spf=pass smtp.mailfrom=evil.example; ' +
      'dkim=pass header.d=evil.example; dmarc=fail (p=REJECT) header.from=paytm.com';
    const r = parseAuthenticationResults(header);
    expect(r.dmarc).toBe('fail');
    expect(authenticationPassesForAutoConfirm(r)).toBe(false);
  });

  it('an allowlisted-sender mail WITHOUT authentication passes still fails (allowlist alone is not proof)', () => {
    // From-display can be forged by the sender — the gate must hold.
    const noAuthHeader = parseAuthenticationResults(null);
    expect(allowedSenders().has('no-reply@paytm.com')).toBe(true);
    expect(authenticationPassesForAutoConfirm(noAuthHeader)).toBe(false);
  });
});
