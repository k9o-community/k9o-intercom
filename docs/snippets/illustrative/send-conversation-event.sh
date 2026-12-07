# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Send one signed conversation event to the extension's webhook path, as Intercom does.
# Reads the signing secret from INTERCOM_WEBHOOK_SECRET, the value you entered for the path in the Console.
: "${INTERCOM_WEBHOOK_SECRET:?Set INTERCOM_WEBHOOK_SECRET.}"

body='{"type":"notification_event","id":"<event-id>","topic":"conversation.user.created","created_at":'"$(date +%s)"',"data":{"item":{"id":"<conversation-id>","state":"open","priority":"not_priority","subject":"Test conversation","contacts":{"contacts":[{"id":"<contact-id>"}]}}}}'

# Intercom signs the raw body with HMAC-SHA1 and sends "sha1=<hex>" in X-Hub-Signature.
signature="sha1=$(printf '%s' "$body" | openssl dgst -sha1 -hmac "$INTERCOM_WEBHOOK_SECRET" | awk '{print $NF}')"

curl -i -X POST "<webhook-url>" \
  -H "Content-Type: application/json" \
  -H "X-Hub-Signature: $signature" \
  --data-binary "$body"

# A 4xx means the gateway or the extension refused the delivery; the body names the reason.
