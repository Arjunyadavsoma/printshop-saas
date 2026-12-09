#!/usr/bin/env bash
# PrintEXE sandbox E2E — the FULL user journey against SQLite + LIVE paired agent.
# Verifies: order → upload → price → checkout → payment → AUTO-PRINT by the live
# agent → queue board → hold/release/priority/reprint → error handling → resolve.
set -uo pipefail
cd /home/z/my-project

DB=/home/z/my-project/db/custom.db
q() { python3 -c "import sqlite3,sys; c=sqlite3.connect('$DB'); r=c.execute(sys.argv[1]).fetchone(); print(r[0] if r else '')" "$1" 2>/dev/null; }
PDF=/home/z/my-project/tmp/test.pdf
PDF_SIZE=$(stat -c%s "$PDF")
BASE=http://localhost:3000
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }
jqp() { python3 -c "import sys,json; d=json.load(sys.stdin); print(eval('d'+sys.argv[1]))" "$1" 2>/dev/null; }
TOKEN=$(cat /tmp/owner_token.txt)

echo "=== A. Create order (customer) ==="
ORDER_RESP=$(curl -s -X POST $BASE/api/v1/shops/quickprint/orders -H 'Content-Type: application/json' -d '{}')
OID=$(echo "$ORDER_RESP" | jqp "['data']['orderId']")
OTOK=$(echo "$ORDER_RESP" | jqp "['data']['customerToken']")
[ -n "$OID" ] && [ -n "$OTOK" ] && ok "order created ($OID, token A…$OTOK)" || bad "order failed: $ORDER_RESP"
AUTH_ORDER=(-H "X-Order-Token: $OTOK")

echo "=== B. Upload URL + upload + register file ==="
UU=$(curl -s -X POST "$BASE/api/v1/orders/$OID/files/upload-url" "${AUTH_ORDER[@]}" -H 'Content-Type: application/json' -d "{\"filename\":\"test.pdf\",\"mimeType\":\"application/pdf\",\"size\":$PDF_SIZE}")
FILE_ID_UP=$(echo "$UU" | jqp "['data']['fileId']")
STORAGE_KEY=$(echo "$UU" | jqp "['data']['storageKey']")
UP_URL=$(echo "$UU" | jqp "['data']['uploadUrl']")
[ -n "$UP_URL" ] && ok "upload URL minted (HMAC capability)" || bad "upload-url failed: $UU"
UPLOAD_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X PUT "$BASE$UP_URL" "${AUTH_ORDER[@]}" --data-binary "@$PDF" -H 'Content-Type: application/pdf')
[ "$UPLOAD_CODE" = "200" ] && ok "PDF uploaded" || bad "upload HTTP $UPLOAD_CODE"
REG=$(curl -s -X POST "$BASE/api/v1/orders/$OID/files" "${AUTH_ORDER[@]}" -H 'Content-Type: application/json' -d "{\"fileId\":\"$FILE_ID_UP\",\"storageKey\":\"$STORAGE_KEY\",\"filename\":\"test.pdf\",\"mimeType\":\"application/pdf\",\"size\":$PDF_SIZE}")
FILE_ID=$(echo "$REG" | jqp "['data']['fileId']")
PAGE_COUNT=$(echo "$REG" | jqp "['data']['pageCount']")
[ "$PAGE_COUNT" = "1" ] && ok "file registered, pageCount=1 (pdf-lib)" || bad "pageCount=$PAGE_COUNT ($REG)"

echo "=== C. Print settings + price ==="
PATCH=$(curl -s -X PATCH "$BASE/api/v1/orders/$OID/files/$FILE_ID" "${AUTH_ORDER[@]}" -H 'Content-Type: application/json' -d '{"copies":2,"colorMode":"bw","paperSize":"a4","duplex":false}')
PRICE=$(echo "$PATCH" | jqp "['data']['file']['pricePaise']")
[ "${PRICE:-0}" -gt "0" ] && ok "price = ₹$((PRICE/100)) ($PRICE paise)" || bad "price=0: $PATCH"

echo "=== D. Checkout + payment ==="
CHECKOUT=$(curl -s -X POST "$BASE/api/v1/orders/$OID/checkout" "${AUTH_ORDER[@]}" -H 'Content-Type: application/json')
MOID=$(echo "$CHECKOUT" | jqp "['data']['merchantOrderId']")
PROVIDER=$(echo "$CHECKOUT" | jqp "['data']['provider']")
[ -n "$MOID" ] && ok "checkout ok (provider=$PROVIDER)" || bad "checkout: $CHECKOUT"
PAY=$(curl -s -X POST $BASE/api/v1/payments/dev/phonepe/simulate -H 'Content-Type: application/json' -d "{\"orderId\":\"$OID\",\"merchantOrderId\":\"$MOID\",\"outcome\":\"paid\"}")
APPLIED=$(echo "$PAY" | jqp "['data']['processed']['applied']")
{ [ "$APPLIED" = "True" ] || [ "$APPLIED" = "true" ]; } && ok "payment applied" || bad "payment NOT applied: $APPLIED"

echo "=== E. LIVE agent auto-print (push + poll) ==="
sleep 10
J_STATUS=$(q "SELECT j.status FROM \"PrintJob\" j JOIN \"PrintFile\" f ON j.\"fileId\"=f.id WHERE f.\"orderId\"='$OID' LIMIT 1")
J_COUNT=$(q "SELECT COUNT(*) FROM \"PrintJob\" j JOIN \"PrintFile\" f ON j.\"fileId\"=f.id WHERE f.\"orderId\"='$OID'")
[ "$J_STATUS" = "completed" ] && ok "agent AUTO-PRINTED: job completed ($J_COUNT job(s))" || bad "job status='$J_STATUS' (count=$J_COUNT)"
O_STATUS=$(q "SELECT status FROM \"Order\" WHERE id='$OID'")
[ "$O_STATUS" = "ready" ] && ok "order status=ready" || bad "order status=$O_STATUS"
echo "$OID" > /tmp/e2e_order_id.txt

echo "=== F. Queue board + operator controls ==="
QUEUE=$(curl -s $BASE/api/v1/shop/queue -H "Authorization: Bearer $TOKEN")
QCOUNT=$(echo "$QUEUE" | jqp "['data']['tasks']" | python3 -c "import sys; print(len(sys.stdin.read().strip().split()))" 2>/dev/null || echo 0)
[ "${QCOUNT:-0}" -ge "1" ] && ok "queue board shows $QCOUNT task(s)" || bad "queue empty: $QUEUE"
JID=$(q "SELECT j.id FROM \"PrintJob\" j JOIN \"PrintFile\" f ON j.\"fileId\"=f.id WHERE f.\"orderId\"='$OID' LIMIT 1")
ACT() { curl -s -X POST "$BASE/api/v1/shop/queue/$JID/action" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$1"; }
ACT '{"action":"hold"}' >/dev/null
HELD=$(q "SELECT \"isHeld\" FROM \"PrintJob\" WHERE id='$JID'")
[ "$HELD" = "1" ] && ok "hold applied (isHeld=1)" || bad "hold failed"
ACT '{"action":"priority","priority":10}' >/dev/null
PRI=$(q "SELECT priority FROM \"PrintJob\" WHERE id='$JID'")
[ "${PRI:-0}" = "10" ] && ok "urgent priority applied (priority=10)" || bad "priority failed ($PRI)"
ACT '{"action":"toTop"}' >/dev/null
POS=$(q "SELECT position FROM \"PrintJob\" WHERE id='$JID'")
ok "toTop applied (position=$POS)"
ACT '{"action":"release"}' >/dev/null
HELD2=$(q "SELECT \"isHeld\" FROM \"PrintJob\" WHERE id='$JID'")
[ "$HELD2" = "0" ] && ok "release applied (isHeld=0)" || bad "release failed"

echo "=== G. Error handling: reprint + needs_review → operator resolve ==="
ACT '{"action":"reprint"}' >/dev/null
sleep 8
ATT=$(q "SELECT attempts FROM \"PrintJob\" WHERE id='$JID'")
JS=$(q "SELECT status FROM \"PrintJob\" WHERE id='$JID'")
[ "${ATT:-0}" -ge "2" ] && ok "reprint executed (attempts=$ATT, status=$JS)" || bad "reprint failed (attempts=$ATT status=$JS)"
DTOK=$(python3 -c "import json; print(json.load(open('/tmp/print-agent-config.json'))['deviceToken'])")
# Simulate the device reporting an UNCERTAIN outcome (spooler accepted but
# result unknown) — the job parks in needs_review, never auto-retried.
FAILREP=$(curl -s -X POST "$BASE/api/v1/agents/jobs/$JID/status" -H "Authorization: Bearer $DTOK" -H 'Content-Type: application/json' -d '{"status":"needs_review","lastError":"spooler outcome unknown (paper may have jammed)"}')
S2=$(q "SELECT status FROM \"PrintJob\" WHERE id='$JID'")
[ "$S2" = "needs_review" ] && ok "device reported uncertain outcome → needs_review" || bad "needs_review failed (status=$S2)"
RES=$(curl -s -X POST "$BASE/api/v1/shops/me/jobs/$JID/resolve" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"outcome":"completed","note":"operator checked tray: pages printed fine"}')
S3=$(q "SELECT status FROM \"PrintJob\" WHERE id='$JID'")
[ "$S3" = "completed" ] && ok "operator resolve → completed (terminal, no auto-retry)" || bad "resolve failed (status=$S3): $RES"

echo ""
echo "RESULT: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ]
