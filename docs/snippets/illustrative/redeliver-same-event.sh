# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Send the same signed event twice, as an at-least-once redelivery does. The second delivery leaves one row in intercom_events.
# Reads the signing secret from INTERCOM_WEBHOOK_SECRET, the value you entered for the path in the Console.
: "${INTERCOM_WEBHOOK_SECRET:?Set INTERCOM_WEBHOOK_SECRET.}"

body='{"type":"notification_event","id":"<event-id>","topic":"conversation.admin.closed","created_at":'"$(date +%s)"',"data":{"item":{"id":"<conversation-id>","state":"closed","priority":"not_priority"}}}'

# Intercom signs the raw body with HMAC-SHA1 and sends "sha1=<hex>" in X-Hub-Signature.
signature="sha1=$(printf '%s' "$body" | openssl dgst -sha1 -hmac "$INTERCOM_WEBHOOK_SECRET" | awk '{print $NF}')"

for attempt in 1 2; do
  curl -i -X POST "<webhook-url>" \
    -H "Content-Type: application/json" \
    -H "X-Hub-Signature: $signature" \
    --data-binary "$body"
done
