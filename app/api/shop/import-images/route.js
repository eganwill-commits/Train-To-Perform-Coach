import { NextResponse } from "next/server";
import { requireCoach } from "../../../../lib/shopServer";

export const runtime = "nodejs";
export const maxDuration = 60;

/*
  Coach only. Copies product mockups that still point at Custom Ink's image server
  into T2P's own Supabase storage (public bucket "merch") and repoints the product at
  the copies, so the shop doesn't depend on Custom Ink keeping those links alive.
  Runs as the coach, so the storage and table rules decide what it may write.
  Safe to run again: products already on T2P storage are skipped.
*/
export async function POST(request) {
  const db = await requireCoach(request);
  if (!db) return NextResponse.json({ ok: false, error: "coach only" }, { status: 403 });

  const { data: products, error } = await db.from("merch_products").select("id, images");
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

  let copied = 0;
  const failed = [];
  for (const p of products) {
    if (!p.images?.some(u => u.includes("customink.com"))) continue;
    const next = [];
    for (let i = 0; i < p.images.length; i++) {
      const url = p.images[i];
      if (!url.includes("customink.com")) { next.push(url); continue; }
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        const path = `products/${p.id}/${i === 0 ? "front" : i === 1 ? "back" : `view-${i}`}.png`;
        const { error: upErr } = await db.storage.from("merch").upload(path, buf, { contentType: "image/png", upsert: true });
        if (upErr) throw upErr;
        next.push(db.storage.from("merch").getPublicUrl(path).data.publicUrl);
        copied++;
      } catch (e) {
        next.push(url);
        failed.push(`${p.id}: ${e.message}`);
      }
    }
    await db.from("merch_products").update({ images: next, updated_at: new Date().toISOString() }).eq("id", p.id);
  }
  return NextResponse.json({ ok: true, copied, failed });
}
