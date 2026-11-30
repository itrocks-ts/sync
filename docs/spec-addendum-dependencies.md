# Specification addendum 2 — it.rocks dependencies

For `@itrocks/*` dependencies, this addendum takes precedence over the [main specification](spec.md)
and the [architectural addendum](spec-addendum.md).

The browser client and WebSocket server must work in a standalone web application with their declared dependencies.
Every direct and transitive dependency must be usable independently of the it.rocks framework.

A basic `@itrocks/*` package may be reused to avoid reimplementing functionality required by `@itrocks/sync`.
The functionality of the package and its transitive dependencies must be limited to what `@itrocks/sync` needs.
