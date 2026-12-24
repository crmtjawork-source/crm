import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import { getPublicShare } from "@/lib/server/shares";
import { ShareGallery } from "@/components/share/ShareGallery";
import { ShareReport } from "@/components/share/ShareReport";

// Public page for a shared record (property / deal). No login: the token in
// the link is the credential. Always fresh — unpublishing / expiry apply at once.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/s/[token]">): Promise<Metadata> {
  const { token } = await params;
  const share = await getPublicShare(supabaseAdmin(), token);
  if (!share) return { title: "הקישור אינו זמין", robots: { index: false, follow: false } };
  const cover = share.images[0];
  return {
    title: share.title,
    description: share.intro ?? share.brand.name,
    robots: { index: false, follow: false },
    openGraph: { title: share.title, description: share.intro ?? share.brand.name, images: cover ? [`/api/public/shares/${token}/file/${cover.id}`] : undefined },
  };
}

const size = (b: number | null) => (!b ? "" : b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`);
const kind = (name: string, mime: string | null) => {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (mime === "application/pdf" || ext === "pdf") return "PDF";
  if (["doc", "docx"].includes(ext)) return "DOC";
  if (["xls", "xlsx", "csv"].includes(ext)) return "XLS";
  return (ext || "FILE").slice(0, 4).toUpperCase();
};

// The numbers a buyer looks at first, in this order (first fact whose label matches).
const HIGHLIGHT_PRIORITY = [/מחיר|שווי|עלות|תקציב/, /חדרים/, /מ["״']ר|שטח/, /קומה/, /שכירות|תשואה|תזרים/];
const YES = /^(כן|יש|✓)$/;
const NO = /^(לא|אין)$/;

export default async function SharedRecordPage({ params }: PageProps<"/s/[token]">) {
  const { token } = await params;
  const share = await getPublicShare(supabaseAdmin(), token, { countView: true });
  if (!share) notFound();
  const accent = share.brand.accentColor ?? "#1e90ff";
  const navy = share.brand.secondaryColor ?? "#133a91";
  const file = (id: string) => `/api/public/shares/${token}/file/${id}`;
  const digits = share.brand.phone?.replace(/\D/g, "") ?? "";
  const intl = digits.startsWith("0") ? `972${digits.slice(1)}` : digits;
  const cover = share.images[0];

  // Split the shared fields: headline numbers, "what the property has" chips, the rest as detail rows.
  const highlights: typeof share.facts = [];
  for (const re of HIGHLIGHT_PRIORITY) {
    if (highlights.length >= 4) break;
    const f = share.facts.find((x) => !highlights.includes(x) && !x.href && re.test(x.label) && !YES.test(x.value) && !NO.test(x.value));
    if (f) highlights.push(f);
  }
  const rest = share.facts.filter((f) => !highlights.includes(f));
  const amenities = rest.filter((f) => YES.test(f.value));
  const details = rest.filter((f) => !YES.test(f.value) && !NO.test(f.value) && f.value !== share.title);

  const heading = "font-heebo font-extrabold tracking-tight";
  const bar = <span aria-hidden className="block h-1 w-12 rounded-full mt-3" style={{ backgroundColor: accent }} />;

  return (
    <main className="min-h-screen bg-white text-[#333] pb-20 md:pb-0 font-heebo" style={{ ["--accent" as string]: accent, ["--navy" as string]: navy }}>
      {/* Top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between h-14 bg-white/95 backdrop-blur shadow-[0_1px_12px_rgba(0,0,0,.08)]">
        <div className="flex items-center gap-3 px-5 sm:px-8">
          {share.brand.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={share.brand.logoUrl} alt={share.brand.name} className="h-8 w-auto" />
          ) : (
            <span className={`${heading} text-xl`} style={{ color: navy }}>
              {share.brand.name}
            </span>
          )}
        </div>
        {intl && (
          <a href={`https://wa.me/${intl}`} target="_blank" rel="noopener noreferrer" className="h-full px-6 flex items-center bg-[#1c1c1c] text-white text-sm font-bold hover:bg-black transition-colors">
            דברו איתנו
          </a>
        )}
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden" style={{ backgroundColor: "#fafaff" }}>
        {cover ? (
          <div className="relative h-[58vh] min-h-80 max-h-[600px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={file(cover.id)} alt={share.title} className="absolute inset-0 w-full h-full object-cover" />
            <div className="absolute inset-0" style={{ background: `linear-gradient(to top, ${navy}f2 0%, ${navy}55 45%, transparent 100%)` }} />
            <div className="absolute inset-x-0 bottom-0 px-5 sm:px-10 pb-16 md:pb-20 max-w-5xl mx-auto">
              <span className="inline-block text-xs font-bold px-3 py-1 rounded-full bg-white/90 mb-3" style={{ color: navy }}>
                נכס מוצג
              </span>
              <h1 className={`${heading} text-4xl sm:text-6xl text-white leading-[1.05]`}>{share.title}</h1>
              {share.intro && <p className="mt-3 text-white/90 text-base sm:text-lg max-w-2xl ">{share.intro}</p>}
            </div>
          </div>
        ) : (
          <div className="px-5 sm:px-10 pt-16 pb-24 max-w-5xl mx-auto text-center">
            <h1 className={`${heading} text-5xl sm:text-7xl leading-[1.05]`} style={{ color: accent }}>
              {share.title}
            </h1>
          </div>
        )}
        {/* Wave edge, as on the brand's site */}
        <svg viewBox="0 0 1440 60" preserveAspectRatio="none" className="absolute bottom-0 inset-x-0 w-full h-10 sm:h-14 block" aria-hidden>
          <path d="M0 60 L0 22 Q360 0 720 18 T1440 14 L1440 60 Z" fill={accent} />
          <path d="M0 22 Q360 0 720 18 T1440 14" fill="none" stroke={navy} strokeWidth="5" />
        </svg>
      </section>

      {/* Headline numbers on the brand colour */}
      {highlights.length > 0 && (
        <section style={{ backgroundColor: accent }} className="text-white">
          <dl className={`max-w-5xl mx-auto px-5 sm:px-10 py-8 grid gap-6 text-center ${highlights.length >= 4 ? "grid-cols-2 sm:grid-cols-4" : highlights.length === 3 ? "grid-cols-3" : highlights.length === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
            {highlights.map((f, i) => (
              <div key={i}>
                <dd className={`${heading} text-3xl sm:text-4xl`}>{f.value}</dd>
                <dt className="mt-1 text-sm text-white/85">{f.label}</dt>
              </div>
            ))}
          </dl>
        </section>
      )}

      <div className="max-w-5xl mx-auto px-5 sm:px-10">
        {/* Intro under the title when there is no cover photo (with a photo it sits in the hero) */}
        {share.intro && !cover && (
          <section className="pt-12 max-w-3xl">
            <p className="text-lg sm:text-xl leading-9 text-[#595959] whitespace-pre-wrap">{share.intro}</p>
          </section>
        )}

        {amenities.length > 0 && (
          <section className="pt-12">
            <h2 className={`${heading} text-2xl sm:text-3xl text-[#1c1c1c]`}>מה יש בנכס</h2>
            {bar}
            <ul className="mt-6 flex flex-wrap gap-2.5">
              {amenities.map((f, i) => (
                <li key={i} className="inline-flex items-center gap-2 rounded-full bg-[#fafaff] border border-[#e3e8f5] px-4 py-2 text-sm font-semibold" style={{ color: navy }}>
                  <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden fill="none" stroke={accent} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 10.5l4 4 8-9" />
                  </svg>
                  {f.label}
                </li>
              ))}
            </ul>
          </section>
        )}

        {details.length > 0 && (
          <section className="pt-12">
            <h2 className={`${heading} text-2xl sm:text-3xl text-[#1c1c1c]`}>פרטי הנכס</h2>
            {bar}
            <dl className="mt-6 grid sm:grid-cols-2 gap-x-12">
              {details.map((f, i) => (
                <div key={i} className="flex items-baseline justify-between gap-4 py-3.5 border-b border-[#ececf3]">
                  <dt className="text-[#7a7a85] text-sm">{f.label}</dt>
                  <dd className="font-bold text-[#1c1c1c] text-left break-words">
                    {f.href ? (
                      <a href={f.href} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: accent }}>
                        {f.value}
                      </a>
                    ) : (
                      f.value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {share.report && <ShareReport report={share.report} accent={accent} navy={navy} />}

        {share.texts.map((t, i) => (
          <section key={i} className="pt-12 max-w-3xl">
            <h2 className={`${heading} text-2xl sm:text-3xl text-[#1c1c1c]`}>{t.label}</h2>
            {bar}
            <p className="mt-5 leading-8 text-[#595959] whitespace-pre-wrap text-base sm:text-lg">{t.value}</p>
          </section>
        ))}

        {share.images.length > 0 && (
          <section className="pt-12">
            <h2 className={`${heading} text-2xl sm:text-3xl text-[#1c1c1c]`}>גלריית תמונות</h2>
            {bar}
            <div className="mt-6">
              <ShareGallery images={share.images.map((im) => ({ src: file(im.id), alt: im.caption ?? im.name, caption: im.caption }))} />
            </div>
          </section>
        )}

        {share.documents.length > 0 && (
          <section className="pt-12">
            <h2 className={`${heading} text-2xl sm:text-3xl text-[#1c1c1c]`}>מסמכים</h2>
            {bar}
            <ul className="mt-6 grid sm:grid-cols-2 gap-4">
              {share.documents.map((d) => (
                <li key={d.id}>
                  <a href={file(d.id)} target="_blank" rel="noopener noreferrer" className="group flex items-center gap-4 rounded-xl border border-[#e3e8f5] bg-[#fafaff] p-4 hover:shadow-[0_6px_24px_rgba(19,58,145,.12)] hover:-translate-y-0.5 transition">
                    <span className="grid place-items-center h-14 w-12 rounded-md text-[11px] font-extrabold text-white shrink-0" style={{ backgroundColor: navy }}>
                      {kind(d.name, d.mime)}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold text-[#1c1c1c] truncate">{d.name.replace(/\.[^.]+$/, "")}</span>
                      <span className="block text-xs text-[#7a7a85] mt-0.5">{size(d.size)}</span>
                    </span>
                    <span className="text-sm font-bold group-hover:underline" style={{ color: accent }}>
                      צפייה
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {/* Contact */}
      <section className="mt-16 text-white" style={{ backgroundColor: navy }}>
        <svg viewBox="0 0 1440 40" preserveAspectRatio="none" className="block w-full h-8 -mt-px" aria-hidden>
          <path d="M0 0 L0 0 L1440 0 L1440 14 Q1080 40 720 18 T0 22 Z" fill="#fff" />
        </svg>
        <div className="max-w-5xl mx-auto px-5 sm:px-10 py-14 text-center">
          <h2 className={`${heading} text-3xl sm:text-5xl`}>מעוניינים בנכס?</h2>
          <p className="mt-3 text-white/80 text-lg">נשמח לענות על כל שאלה ולתאם סיור{share.brand.contactName ? ` · ${share.brand.contactName}` : ""}</p>
          {intl ? (
            <div className="mt-8 flex flex-wrap gap-3 justify-center">
              <a href={`https://wa.me/${intl}`} target="_blank" rel="noopener noreferrer" className="rounded-md px-8 py-3.5 font-bold text-white hover:brightness-110 transition" style={{ backgroundColor: accent }}>
                דברו איתנו בוואטסאפ
              </a>
              <a href={`tel:+${intl}`} className="rounded-md px-8 py-3.5 font-bold border border-white/50 hover:bg-white/10 transition">
                חייגו עכשיו
              </a>
            </div>
          ) : null}
          <p className="mt-12 text-sm text-white/55">{share.brand.name}</p>
        </div>
      </section>

      {intl && (
        <div className="md:hidden fixed bottom-0 inset-x-0 z-30 p-3 bg-white/95 backdrop-blur border-t border-[#e3e8f5] flex gap-2">
          <a href={`https://wa.me/${intl}`} target="_blank" rel="noopener noreferrer" className="flex-1 text-center rounded-md py-3 text-white font-bold" style={{ backgroundColor: accent }}>
            דברו איתנו
          </a>
          <a href={`tel:+${intl}`} className="rounded-md py-3 px-5 border border-[#cfd6e8] font-bold" style={{ color: navy }}>
            חייגו
          </a>
        </div>
      )}
    </main>
  );
}
