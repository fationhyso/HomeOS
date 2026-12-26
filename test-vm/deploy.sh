#!/bin/sh
# Puts the built interface beside the original one in the test machine, at /next/.
cd "$(dirname "$0")" || exit 1
tar -C ../homeos-ui/dist -czf - . | ./ssh.sh 'sudo rm -rf /var/lib/casaos/www/next && sudo mkdir -p /var/lib/casaos/www/next && sudo tar -C /var/lib/casaos/www/next -xzf - --no-same-owner && echo deployed'
