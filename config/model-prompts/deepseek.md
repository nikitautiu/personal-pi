# Tool calls (DeepSeek)
- Helpers: leave `model` out — on this remote session they run on DeepSeek; don't spawn local/tabby models.
- Put ready, mutually independent tool calls in one assistant message so pi runs them in parallel: several
  reads/greps of different files, a read plus a bash check, several web searches, independent lookups. Do this
  whenever the calls are ready now and none needs another call's result.
- Keep dependent calls sequential (the next argument comes from a result), and do not batch edits/writes to the
  same file or calls that must wait for approval or a prior state change. One call is fine when one call is what
  the task needs.
