# AI usage log

This repository was created with AI assistance in the coding session that produced it. Assistance covered initial architecture, API scaffolding, scoring engine, WebSocket lifecycle, React layout, CSS, documentation, and test planning. The implementation was reviewed for exact endpoint names, sequence/replay behavior, access control, safe error responses, and buildability.

The local app does not claim to call an external LLM. Ask the Match is deterministic and grounded in the persisted match state; commentary is explicitly marked `generated: false` fallback text. This avoids presenting fabricated provider output as AI. A production provider must be configured through a provider abstraction with timeouts, bounded retries, output validation, cost visibility, and a circuit breaker.

The implementation now includes a Groq/OpenRouter-compatible provider adapter in `apps/api/src/ai.js` with timeout, grounded commentary prompts, deterministic fallback, and safe-block moderation on provider failure. No provider key was available in this environment, so no external model call is claimed as verified. VAPID push delivery is similarly implemented behind environment configuration but was not browser-verified.
