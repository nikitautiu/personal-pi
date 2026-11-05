#!/usr/bin/env bash
# Tier 224k: see llm-serve.sh and ~/.config/llm-serve/tabby-224k.yml
exec "$(dirname "$0")/llm-serve.sh" 224k
