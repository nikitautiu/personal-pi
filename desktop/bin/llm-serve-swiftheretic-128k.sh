#!/usr/bin/env bash
# Tier swiftheretic-128k: see llm-serve.sh and ~/.config/llm-serve/tabby-swiftheretic-128k.yml
exec "$(dirname "$0")/llm-serve.sh" swiftheretic-128k
