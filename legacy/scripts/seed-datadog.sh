#!/bin/bash
# Seed Datadog with realistic test data for E2E testing
# Usage: DD_API_KEY=xxx DD_APP_KEY=xxx DD_SITE=us5.datadoghq.com ./scripts/seed-datadog.sh

set -e

API_KEY="${DD_API_KEY:?DD_API_KEY required}"
APP_KEY="${DD_APP_KEY:?DD_APP_KEY required}"
SITE="${DD_SITE:-us5.datadoghq.com}"
BASE="https://api.${SITE}/api"
NOW=$(date +%s)

echo "=== Seeding Datadog ($SITE) ==="

# 1. Submit custom metrics for checkout-service
echo "--- Submitting metrics ---"
curl -s -X POST "${BASE}/v2/series" \
  -H "DD-API-KEY: $API_KEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"series\": [
      {
        \"metric\": \"trace.http.request.duration\",
        \"type\": 3,
        \"points\": [
          {\"timestamp\": $((NOW - 3600)), \"value\": 0.045},
          {\"timestamp\": $((NOW - 3000)), \"value\": 0.048},
          {\"timestamp\": $((NOW - 2400)), \"value\": 0.052},
          {\"timestamp\": $((NOW - 1800)), \"value\": 0.12},
          {\"timestamp\": $((NOW - 1200)), \"value\": 0.15},
          {\"timestamp\": $((NOW - 600)),  \"value\": 0.095},
          {\"timestamp\": $NOW,            \"value\": 0.065}
        ],
        \"resources\": [{\"name\": \"checkout-service\", \"type\": \"service\"}],
        \"tags\": [\"service:checkout-service\", \"env:production\"]
      },
      {
        \"metric\": \"trace.http.request.errors\",
        \"type\": 3,
        \"points\": [
          {\"timestamp\": $((NOW - 3600)), \"value\": 0.001},
          {\"timestamp\": $((NOW - 3000)), \"value\": 0.002},
          {\"timestamp\": $((NOW - 2400)), \"value\": 0.015},
          {\"timestamp\": $((NOW - 1800)), \"value\": 0.045},
          {\"timestamp\": $((NOW - 1200)), \"value\": 0.025},
          {\"timestamp\": $((NOW - 600)),  \"value\": 0.008},
          {\"timestamp\": $NOW,            \"value\": 0.003}
        ],
        \"resources\": [{\"name\": \"checkout-service\", \"type\": \"service\"}],
        \"tags\": [\"service:checkout-service\", \"env:production\"]
      },
      {
        \"metric\": \"trace.http.request.hits\",
        \"type\": 3,
        \"points\": [
          {\"timestamp\": $((NOW - 3600)), \"value\": 1200},
          {\"timestamp\": $((NOW - 3000)), \"value\": 1150},
          {\"timestamp\": $((NOW - 2400)), \"value\": 980},
          {\"timestamp\": $((NOW - 1800)), \"value\": 750},
          {\"timestamp\": $((NOW - 1200)), \"value\": 890},
          {\"timestamp\": $((NOW - 600)),  \"value\": 1100},
          {\"timestamp\": $NOW,            \"value\": 1180}
        ],
        \"resources\": [{\"name\": \"checkout-service\", \"type\": \"service\"}],
        \"tags\": [\"service:checkout-service\", \"env:production\"]
      }
    ]
  }" | python3 -m json.tool

# 2. Submit deploy event
echo ""
echo "--- Submitting deploy event ---"
curl -s -X POST "${BASE}/v1/events" \
  -H "DD-API-KEY: $API_KEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"title\": \"deploy checkout-service v2.5.1\",
    \"text\": \"Deployed checkout-service v2.5.1 to production. Changes: fix payment timeout handling, update Stripe SDK.\",
    \"date_happened\": $((NOW - 1800)),
    \"tags\": [\"service:checkout-service\", \"env:production\", \"type:deployment\", \"version:2.5.1\"],
    \"alert_type\": \"info\",
    \"source_type_name\": \"deployment\"
  }" | python3 -m json.tool

# 3. Submit error event
echo ""
echo "--- Submitting error event ---"
curl -s -X POST "${BASE}/v1/events" \
  -H "DD-API-KEY: $API_KEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"title\": \"High error rate on checkout-service\",
    \"text\": \"Error rate spiked to 4.5% on checkout-service after deploy v2.5.1. Top errors: PaymentTimeoutException, StripeConnectionError.\",
    \"date_happened\": $((NOW - 1200)),
    \"tags\": [\"service:checkout-service\", \"env:production\", \"type:error_spike\"],
    \"alert_type\": \"error\"
  }" | python3 -m json.tool

# 4. Submit logs
echo ""
echo "--- Submitting logs ---"
curl -s -X POST "https://http-intake.logs.${SITE}/api/v2/logs" \
  -H "DD-API-KEY: $API_KEY" \
  -H "Content-Type: application/json" \
  -d "[
    {
      \"message\": \"PaymentTimeoutException: Stripe API timeout after 30000ms at CheckoutController.processPayment\",
      \"ddsource\": \"java\",
      \"ddtags\": \"service:checkout-service,env:production,version:2.5.1\",
      \"hostname\": \"checkout-prod-01\",
      \"service\": \"checkout-service\",
      \"status\": \"error\"
    },
    {
      \"message\": \"StripeConnectionError: Connection refused to api.stripe.com:443 at PaymentGateway.charge\",
      \"ddsource\": \"java\",
      \"ddtags\": \"service:checkout-service,env:production,version:2.5.1\",
      \"hostname\": \"checkout-prod-02\",
      \"service\": \"checkout-service\",
      \"status\": \"error\"
    },
    {
      \"message\": \"Order processing completed successfully for order_id=ORD-98234\",
      \"ddsource\": \"java\",
      \"ddtags\": \"service:checkout-service,env:production\",
      \"hostname\": \"checkout-prod-01\",
      \"service\": \"checkout-service\",
      \"status\": \"info\"
    }
  ]"

echo ""
echo ""
echo "=== Seed complete. Data should appear in Datadog within 1-2 minutes. ==="
