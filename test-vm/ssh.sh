#!/bin/sh
exec ssh -q -i "$(dirname "$0")/../.cache/vm/key" -p 8122 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 tester@127.0.0.1 "$@"
