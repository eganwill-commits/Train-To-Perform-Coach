import { NextResponse } from "next/server";
import { requireCoach, stripe } from "../../../../lib/shopServer";

export const runtime = "nodejs";

/*
  Coach only. Lists paid shop orders straight from Stripe (newest first) and joins the
  coach's own fulfillment status from merch_order_status. Nothing about the order is
  copied into Supabase, so Stripe stays the single record of what was paid.
*/
export async function GET(request) {
  const db = await requireCoach(request);
  if (!db) return NextResponse.json({ ok: false, error: "coach only" }, { status: 403 });

  try {
    const orders = [];
    let starting_after;
    for (let page = 0; page < 3; page++) {
      const list = await stripe("GET", "checkout/sessions", {
        limit: 100,
        status: "complete",
        starting_after,
        expand: ["data.line_items"],
      });
      for (const s of list.data) {
        if (s.metadata?.source !== "t2p-shop" || s.payment_status !== "paid") continue;
        const cartStr = Object.keys(s.metadata).filter(k => k.startsWith("cart_")).sort((a, b) => +a.slice(5) - +b.slice(5)).map(k => s.metadata[k]).join("");
        const cart = cartStr ? cartStr.split(";").map(x => { const [id, size, qty] = x.split("|"); return { id, size, qty: +qty }; }) : [];
        const ship = s.shipping_details || s.collected_information?.shipping_details || {};
        orders.push({
          id: s.id,
          created: s.created * 1000,
          email: s.customer_details?.email,
          name: ship.name || s.customer_details?.name,
          phone: s.customer_details?.phone,
          address: ship.address || s.customer_details?.address,
          subtotal: s.amount_subtotal / 100,
          shipping: (s.total_details?.amount_shipping || 0) / 100,
          tax: (s.total_details?.amount_tax || 0) / 100,
          total: s.amount_total / 100,
          lines: (s.line_items?.data || []).map(l => ({ name: l.description, qty: l.quantity, amount: l.amount_total / 100 })),
          cart,
        });
      }
      if (!list.has_more) break;
      starting_after = list.data[list.data.length - 1].id;
    }
    const ids = orders.map(o => o.id);
    const { data: statuses } = ids.length ? await db.from("merch_order_status").select("*").in("session_id", ids) : { data: [] };
    const byId = Object.fromEntries((statuses || []).map(s => [s.session_id, s]));
    for (const o of orders) { o.status = byId[o.id]?.status || "new"; o.notes = byId[o.id]?.notes || ""; }
    return NextResponse.json({ ok: true, orders });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e.message }, { status: e.status || 500 });
  }
}
