#!/usr/bin/env bash
# Tier swift-224k: see llm-serve.sh and ~/.config/llm-serve/tabby-swift-224k.yml
exec "$(dirname "$0")/llm-serve.sh" swift-224k
