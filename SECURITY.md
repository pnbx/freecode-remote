# Security

freecode remote gives a web page the ability to type into an agent that can run
commands on your computer. Treat the session link like a password.

## The design

- The bridge listens on `0.0.0.0` so your phone can reach it on the LAN.
- Every `/api/*` request needs the token, either as `?t=<token>` or an
  `X-Token` header. Missing or wrong tokens get `401`.
- The token is random per run unless you pass `--token`.
- The phone page itself is public so the app can show a readable "this link is
  incomplete" screen instead of a blank page.

That is the whole access-control model. There is no user account, no per-device
pairing, and no rate limiting.

## What that means in practice

- **Anyone who has the link can drive your agent.** The token is in the URL, so
  it leaks through browser history, a screenshot, or a shoulder-surf.
- **Traffic is unencrypted HTTP.** On a shared Wi-Fi network, someone on the same
  network can read your prompts, the code freecode writes, and the token itself.
- **The agent has your permissions.** If it can delete files or install
  packages, so can anyone holding the link.

## Use it this way

1. Only on a network you trust, normally your home Wi-Fi.
2. Never forward the port from your router, and never expose the bridge to the
   internet or to a public Wi-Fi network.
3. Stop the bridge (Ctrl+C) when you are done. A restart with no `--token` mints
   a new token, which revokes the old link.
4. Review what freecode is about to run before you tap *Allow once*. Remote
   approval is exactly where a mistake is easiest to make.

A tunnel or reverse proxy in front of this bridge would remove the LAN
requirement but **not** the authentication one: you would still be exposing a
token-protected remote shell over the network.

## Reporting

If you find a vulnerability, open a private security advisory on GitHub rather
than a public issue. Please include the version, your OS, and the smallest
reproduction you can.
