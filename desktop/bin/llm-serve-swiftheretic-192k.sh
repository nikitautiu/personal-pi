#!/usr/bin/env bash
# Tier swiftheretic-192k: see llm-serve.sh and ~/.config/llm-serve/tabby-swiftheretic-192k.yml
exec "$(dirname "$0")/llm-serve.sh" swiftheretic-192k
