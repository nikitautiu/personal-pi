#!/usr/bin/env bash
# Tier swiftheretic-224k: see llm-serve.sh and ~/.config/llm-serve/tabby-swiftheretic-224k.yml
exec "$(dirname "$0")/llm-serve.sh" swiftheretic-224k
