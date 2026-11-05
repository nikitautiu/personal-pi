#!/usr/bin/env bash
# Tier 192k (fast, DFlash2): see llm-serve.sh and ~/.config/llm-serve/tabby-192k.yml
exec "$(dirname "$0")/llm-serve.sh" 192k
