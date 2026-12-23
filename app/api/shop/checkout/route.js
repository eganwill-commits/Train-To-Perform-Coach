import { NextResponse } from "next/server";
import { anonDb, corsHeaders, stripe } from "../../../../lib/shopServer";

export const runtime = "nodejs";

/*
  Starts a Stripe Checkout for the public T2P shop (traintoperform.fit/shop.html).

  The browser sends only product ids, sizes and quantities. Prices, names and images
  are read here from merch_products, so a shopper can't change what they pay.
  Shipping is the flat rate in merch_settings (free over free_shipping_over, if set).
  Stripe collects the shipping address and payment; the coach app's Merch page lists
  the paid orders straight from Stripe.

  Needs STRIPE_SECRET_KEY on Vercel. Optional SHOP_URL (defaults to
  https://traintoperform.fit/shop.html) for the success / cancel return pages.
*/
export async function OPTIONS(request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) });
}

export async function POST(request) {
  const headers = corsHeaders(request);
  const fail = (error, status = 400) => NextResponse.json({ ok: false, error }, { status, headers });

  let body;
  try { body = await request.json(); } catch { return fail("bad json"); }
  const items = Array.isArray(body?.items) ? body.items.slice(0, 50) : [];
  if (!items.length) return fail("Your cart is empty.");

  const db = anonDb();
  const [{ data: settings }, { data: products, error }] = await Promise.all([
    db.from("merch_settings").select("*").eq("id", 1).maybeSingle(),
    db.from("merch_products").select("id, name, color, sizes, images, price").in("id", [...new Set(items.map(i => String(i.id)))]),
  ]);
  if (error) return fail(error.message, 500);
  if (settings && !settings.store_open) return fail("The store is closed right now.", 409);

  const byId = Object.fromEntries((products || []).map(p => [p.id, p]));
  const lineItems = [];
  const cart = [];
  let subtotal = 0;
  for (const it of items) {
    const p = byId[it.id];
    const qty = Math.max(1, Math.min(20, parseInt(it.qty, 10) || 1));
    if (!p) return fail("One of the items in your cart is no longer available. Please refresh the page.", 409);
    const size = String(it.size || "");
    if (p.sizes?.length && !p.sizes.includes(size)) return fail(`Please pick a size for ${p.name}.`);
    const cents = Math.round(Number(p.price) * 100);
    subtotal += cents * qty;
    lineItems.push({
      quantity: qty,
      price_data: {
        currency: "usd",
        unit_amount: cents,
        product_data: {
          name: p.name,
          description: [p.color, size && size !== "One Size" ? `Size ${size}` : null].filter(Boolean).join(" · ") || undefined,
          images: p.images?.[0] ? [p.images[0]] : undefined,
          metadata: { product_id: p.id, size },
        },
      },
    });
    cart.push(`${p.id}|${size}|${qty}`);
  }

  const flat = Math.round(Number(settings?.shipping_flat ?? 8) * 100);
  const freeOver = settings?.free_shipping_over != null ? Math.round(Number(settings.free_shipping_over) * 100) : null;
  const shipCents = freeOver != null && subtotal >= freeOver ? 0 : flat;

  // Stripe metadata values max out at 500 characters, so the cart is split across keys.
  const metadata = { source: "t2p-shop" };
  const cartStr = cart.join(";");
  for (let i = 0; i * 480 < cartStr.length && i < 20; i++) metadata[`cart_${i}`] = cartStr.slice(i * 480, (i + 1) * 480);

  const shopUrl = process.env.SHOP_URL || "https://traintoperform.fit/shop.html";
  try {
    const session = await stripe("POST", "checkout/sessions", {
      mode: "payment",
      line_items: lineItems,
      shipping_address_collection: { allowed_countries: ["US"] },
      shipping_options: [{
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: shipCents === 0 ? "Free shipping" : "Standard shipping",
          fixed_amount: { amount: shipCents, currency: "usd" },
          delivery_estimate: { minimum: { unit: "business_day", value: 10 }, maximum: { unit: "business_day", value: 21 } },
        },
      }],
      phone_number_collection: { enabled: true },
      metadata,
      success_url: `${shopUrl}?order=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${shopUrl}?order=cancelled`,
    });
    return NextResponse.json({ ok: true, url: session.url }, { headers });
  } catch (e) {
    return fail(e.message, e.status || 500);
  }
}
