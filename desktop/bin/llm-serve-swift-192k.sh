#!/usr/bin/env bash
# Tier swift-192k: see llm-serve.sh and ~/.config/llm-serve/tabby-swift-192k.yml
exec "$(dirname "$0")/llm-serve.sh" swift-192k
