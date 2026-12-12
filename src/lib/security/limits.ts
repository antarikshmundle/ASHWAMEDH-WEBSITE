/**
 * Rate-limit configuration (Phase 0). Changing a number is a reviewed code change.
 *
 * Public forms (later phases; none is live in Phase 0): fixed 10-minute windows.
 *   perIp         the approved default per client address
 *   trustedPerIp  per client address inside RATE_LIMIT_HIGH_TRUST_NETWORKS (campus NAT, many
 *                 students behind one address). Turnstile, consent, honeypot, payload checks and
 *                 the global limit still apply in full.
 *   global        all clients together — a circuit breaker that only counts requests which already
 *                 passed Turnstile, so it does not turn a registration-day surge into a lock-out.
 */

export const PUBLIC_WRITE_WINDOW_SECONDS = 600;

export interface PublicFormLimits {
  perIp: number;
  trustedPerIp: number;
  global: number;
}

export const PUBLIC_FORM_LIMITS = {
  "help-desk": { perIp: 5, trustedPerIp: 60, global: 200 },
  "lost-report": { perIp: 5, trustedPerIp: 60, global: 200 },
  "lost-claim": { perIp: 5, trustedPerIp: 60, global: 200 },
  feedback: { perIp: 5, trustedPerIp: 60, global: 1000 },
} as const satisfies Record<string, PublicFormLimits>;

export type PublicForm = keyof typeof PUBLIC_FORM_LIMITS;

/**
 * Admin sign-in: the same numbers as the Phase 10.1 in-memory throttle. Trusted networks NEVER
 * apply here.
 */
export const ADMIN_LOGIN_LIMITS = {
  bucket: "admin-login",
  perIp: 5,
  global: 50,
  windowSeconds: 900,
} as const;

/**
 * Public certificate verification (Feature 7): a read, not a write, but rate-limited the same way
 * (database counters, keyed-hash IP subjects) so IDs cannot be tried in bulk. IDs carry 80 random
 * bits, so the limits are a second line of defence. A campus behind one address (trusted networks)
 * gets the higher per-IP limit; the global limit always applies. Fails closed.
 */
export const CERTIFICATE_VERIFY_LIMITS = {
  bucket: "certificate-verify",
  perIp: 20,
  trustedPerIp: 200,
  global: 2000,
  windowSeconds: PUBLIC_WRITE_WINDOW_SECONDS,
} as const;
