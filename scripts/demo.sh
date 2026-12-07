#!/usr/bin/env bash
# Executable walkthrough of the cartlogic API against a running server.
#
#   COUPON_NTH_ORDER=2 DATABASE_PATH=./data/demo.db npm run dev   # in one terminal
#   ./scripts/demo.sh                                              # in another
#
# Requires curl and node (used only to pull fields out of JSON). Use a fresh database with
# COUPON_NTH_ORDER=2 so the coupon steps line up.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
JSON='content-type: application/json'

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
call() { # call METHOD PATH [BODY]: print status line + body
  local method=$1 path=$2 body=${3:-}
  if [[ -n $body ]]; then
    curl -sS -X "$method" "$BASE_URL$path" -H "$JSON" -d "$body" -w '\n-> HTTP %{http_code}\n'
  else
    curl -sS -X "$method" "$BASE_URL$path" -w '\n-> HTTP %{http_code}\n'
  fi
}
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[process.argv[1]]))' "$1"; }
new_cart() { curl -sS -X POST "$BASE_URL/carts" | field id; }

step "Catalogue"
call GET /products

step "Create a cart and add items"
CART=$(new_cart)
call POST "/carts/$CART/items" '{"productId":"classic-tee","quantity":2}'
call POST "/carts/$CART/items" '{"productId":"wool-beanie","quantity":1}'

step "Retried add does not double the quantity (409 ITEM_ALREADY_IN_CART)"
call POST "/carts/$CART/items" '{"productId":"classic-tee","quantity":2}'

step "Invalid quantity (400 VALIDATION_ERROR)"
call POST "/carts/$CART/items" '{"productId":"classic-tee","quantity":0}'

step "Change quantity, remove an item, view the cart"
call PATCH "/carts/$CART/items/classic-tee" '{"quantity":3}'
call DELETE "/carts/$CART/items/wool-beanie"
call GET "/carts/$CART"

step "Checkout (201), then retry the same checkout (200, same order, nothing new)"
call POST "/carts/$CART/checkout"
call POST "/carts/$CART/checkout"

step "Coupon generation before the milestone (409 MILESTONE_NOT_REACHED)"
call POST /admin/coupons

step "Second order reaches milestone 2; generate the coupon (201), then again (409)"
CART2=$(new_cart)
call POST "/carts/$CART2/items" '{"productId":"leather-wallet","quantity":1}' >/dev/null
call POST "/carts/$CART2/checkout"
call POST /admin/coupons
call POST /admin/coupons
CODE=$(curl -sS "$BASE_URL/admin/coupons" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).coupons.at(-1).code))')

step "Checkout with the coupon ($CODE)"
CART3=$(new_cart)
call POST "/carts/$CART3/items" '{"productId":"denim-jacket","quantity":1}' >/dev/null
call POST "/carts/$CART3/checkout" "{\"couponCode\":\"$CODE\"}"

step "Reusing the coupon fails (409 COUPON_ALREADY_REDEEMED)"
CART4=$(new_cart)
call POST "/carts/$CART4/items" '{"productId":"classic-tee","quantity":1}' >/dev/null
call POST "/carts/$CART4/checkout" "{\"couponCode\":\"$CODE\"}"

step "Price changes after add-to-cart: checkout charges the current price"
call PATCH /admin/products/classic-tee '{"priceCents":2499}'
call GET "/carts/$CART4"

step "Stock drops below the cart quantity: checkout is rejected, nothing changes"
CART5=$(new_cart)
call POST "/carts/$CART5/items" '{"productId":"limited-edition-print","quantity":3}' >/dev/null
call PATCH /admin/products/limited-edition-print '{"inventory":1}'
call POST "/carts/$CART5/checkout"

step "Manual coupon with a custom code (201), the same code again (409), then redeem it"
call POST /admin/coupons/manual '{"discountPercent":20,"code":"welcome20"}'
call POST /admin/coupons/manual '{"discountPercent":30,"code":"WELCOME20"}'
CART6=$(new_cart)
call POST "/carts/$CART6/items" '{"productId":"canvas-sneakers","quantity":1}' >/dev/null
call POST "/carts/$CART6/checkout" '{"couponCode":"Welcome20"}'

step "Order snapshot and admin report"
ORDER=$(curl -sS "$BASE_URL/carts/$CART3" | field orderId)
call GET "/orders/$ORDER"
call GET /admin/report
