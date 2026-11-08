#!/usr/bin/env bash

validate_tenant_schema() {
  local schema="${1:-}"
  if [[ ! "$schema" =~ ^t_[a-z][a-z0-9_]{0,40}$ ]]; then
    echo "Invalid tenant schema name." >&2
    return 1
  fi
}
