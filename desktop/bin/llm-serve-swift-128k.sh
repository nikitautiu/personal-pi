#!/usr/bin/env bash
# Tier swift-128k: see llm-serve.sh and ~/.config/llm-serve/tabby-swift-128k.yml
exec "$(dirname "$0")/llm-serve.sh" swift-128k
