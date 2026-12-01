import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * The one header Better Auth reads a client's address from. The API writes it
 * on every `/api/auth/*` request, overwriting whatever the client sent, so no
 * caller can choose its rate-limit bucket.
 *
 * Better Auth sees only a Web `Request`, never the socket. By default it keys
 * its rate limit (and the address a session row records) on
 * `X-Forwarded-For` as sent: a client talking to the API directly that sends
 * a new single address each time gets a new bucket, and unlimited password
 * guesses with it; with no header at all every client shares one bucket, so
 * one guesser locks everyone out of signing in. Its own `trustedProxies` names
 * proxies by address, not by count, so it cannot say what `TRUST_PROXY` says.
 * Express can: `main.ts` sets `trust proxy` to that many hops, and `req.ip` is
 * then the address the hop before them saw, or the socket's own address when
 * `TRUST_PROXY=0` — the same address the API's own throttler keys on.
 */
export const AUTH_CLIENT_IP_HEADER = 'x-flama-auth-client-ip';

/** `advanced.ipAddress` for `betterAuth(...)`: read the header above and nothing else. */
export const authIpAddressOptions: { ipAddressHeaders: string[] } = {
  ipAddressHeaders: [AUTH_CLIENT_IP_HEADER],
};

/** The request as Express hands it on: `ip` is set once `trust proxy` has been applied. */
type ExpressRequest = IncomingMessage & { ip?: string };

type Middleware<Req, Res> = (req: Req, res: Res, next: (error?: unknown) => void) => unknown;

/**
 * Wrap the Better Auth route middleware so the client address header is set
 * from `req.ip` before the handler builds its `Request`. With no address (a
 * socket already gone) the header is removed rather than trusting anything the
 * client said.
 */
export function withAuthClientIp<Req extends ExpressRequest, Res extends ServerResponse>(
  inner?: Middleware<Req, Res>,
): (req: Req, res: Res, next: (error?: unknown) => void) => void {
  return (req, res, next) => {
    const ip = req.ip ?? req.socket?.remoteAddress;
    if (ip) req.headers[AUTH_CLIENT_IP_HEADER] = ip;
    else delete req.headers[AUTH_CLIENT_IP_HEADER];
    if (inner) void inner(req, res, next);
    else next();
  };
}
