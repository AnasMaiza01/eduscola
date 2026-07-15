#!/usr/bin/env bash
# Host firewall (Layer 2.1) — deny-by-default, allow only what the platform needs.
# Run as root on the VPS. Review each rule before applying.
#
#   sudo bash deploy/security/ufw-setup.sh
#
# Ports: 2222 (hardened SSH — change BEFORE locking out 22!), 80/443 (Caddy),
# 4010 (gateway) is OPTIONAL — only open it if you hit the API directly instead
# of through Caddy. In the containerised deploy the gateway is NOT published to
# the host, so you normally do NOT open 4010 at all.
set -euo pipefail

SSH_PORT="${SSH_PORT:-2222}"

ufw --force reset
ufw default deny incoming
ufw default allow outgoing

# SSH on the hardened port. Rate-limit to blunt brute force at the firewall too.
ufw limit "${SSH_PORT}/tcp" comment 'SSH (hardened port)'

# HTTP/HTTPS for Caddy (public edge).
ufw allow 80/tcp  comment 'HTTP (ACME + redirect to HTTPS)'
ufw allow 443/tcp comment 'HTTPS'
ufw allow 443/udp comment 'HTTP/3 (QUIC)'

# Gateway direct access — commented OUT by default (goes through Caddy).
# Restrict to your home/office IP if you ever need it:
#   ufw allow from <YOUR_IP> to any port 4010 proto tcp comment 'gateway (admin IP only)'

ufw --force enable
ufw status verbose
echo
echo ">> Before you disconnect: confirm you can open a NEW ssh session on port ${SSH_PORT}."
echo ">> Only then remove any lingering rule for port 22."
