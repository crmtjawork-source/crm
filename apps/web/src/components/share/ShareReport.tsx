import { money, percent, type Report } from "@/lib/propertyReport";

const heading = "font-heebo font-extrabold tracking-tight";

// The investment report on a property's shared page.
export function ShareReport({ report: r, accent, navy }: { report: Report; accent: string; navy: string }) {
  const top = (
    [
      ["הון עצמי נדרש", r.cashNeeded, money],
      ["תזרים חודשי", r.cashFlow, money],
      ["תשואה ברוטו", r.grossYield, percent],
      ["תשואה נטו", r.netYield, percent],
    ] as [string, number | undefined, (n: number) => string][]
  ).filter(([, v]) => v !== undefined);
  const card = "rounded-2xl border border-[#e3e8f5] bg-[#fafaff] p-5 sm:p-6";
  const rows = (items: [string, string | undefined | false][], total?: [string, string]) => (
    <dl className="mt-3">
      {items
        .filter(([, v]) => v)
        .map(([k, v], i) => (
          <div key={i} className="flex items-baseline justify-between gap-4 py-2.5 border-b border-[#ececf3]">
            <dt className="text-[#6a6a75] text-sm">{k}</dt>
            <dd className="font-bold text-[#1c1c1c] tabular-nums">{v}</dd>
          </div>
        ))}
      {total && (
        <div className="flex items-baseline justify-between gap-4 pt-3 text-lg" style={{ color: navy }}>
          <dt className="font-bold">{total[0]}</dt>
          <dd className={`${heading} tabular-nums`}>{total[1]}</dd>
        </div>
      )}
    </dl>
  );
  const title = (t: string) => (
    <h3 className={`${heading} text-lg`} style={{ color: navy }}>
      {t}
    </h3>
  );
  return (
    <section className="pt-12">
      <h2 className={`${heading} text-2xl sm:text-3xl text-[#1c1c1c]`}>דוח השקעה</h2>
      <span aria-hidden className="block h-1 w-12 rounded-full mt-3" style={{ backgroundColor: accent }} />
      {top.length > 0 && (
        <dl className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-3">
          {top.map(([label, v, fmt]) => (
            <div key={label} className="rounded-2xl p-5 text-white" style={{ backgroundColor: navy }}>
              <dt className="text-sm text-white/80">{label}</dt>
              <dd className={`${heading} mt-1 text-2xl sm:text-3xl tabular-nums`}>{fmt(v!)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-4 grid md:grid-cols-2 gap-4 items-start">
        {r.price !== undefined && (
          <div className={card}>
            {title("כמה כסף צריך")}
            {rows(
              [
                ["מחיר הנכס", money(r.price)],
                [`משכנתא${r.ltv ? ` (${r.ltv}%)` : ""}`, Boolean(r.loan) && money(r.loan!)],
                ["הון עצמי לרכישה", r.equity !== undefined && money(r.equity)],
                ...r.costs.map((c): [string, string] => [c.label, money(c.amount)]),
              ],
              r.cashNeeded !== undefined ? ["סה״כ הון עצמי נדרש", money(r.cashNeeded)] : undefined
            )}
          </div>
        )}
        {r.rent !== undefined && (
          <div className={card}>
            {title("כל חודש")}
            {rows(
              [
                ["שכירות צפויה", money(r.rent)],
                [r.vacantMonths === 1 ? "חודש ריק בשנה, בממוצע לחודש" : `${r.vacantMonths} חודשים ריקים בשנה, בממוצע לחודש`, Boolean(r.vacantMonths) && money((-r.rent * Math.min(r.vacantMonths!, 12)) / 12)],
                ["הוצאות שוטפות", Boolean(r.monthlyCosts) && money(-r.monthlyCosts!)],
                ["החזר משכנתא", Boolean(r.payment) && money(-r.payment!)],
              ],
              r.cashFlow !== undefined ? ["תזרים חודשי ממוצע", money(r.cashFlow)] : undefined
            )}
            {Boolean(r.payment) && (
              <p className="mt-2 text-xs text-[#6a6a75]">
                משכנתא ל-{r.years} שנים בריבית שנתית של {r.rate}%
              </p>
            )}
          </div>
        )}
        {(r.marketValue !== undefined || r.perMeter !== undefined || r.comps.length > 0) && (
          <div className={`${card} md:col-span-2`}>
            {title("המחיר מול השוק")}
            {rows([
              ["שווי שוק", r.marketValue !== undefined && money(r.marketValue)],
              ["הפער מתחת לשווי השוק", r.belowMarket !== undefined && r.belowMarket > 0 && money(r.belowMarket)],
              ["מחיר למ״ר בנכס", r.perMeter !== undefined && money(r.perMeter)],
              ["ממוצע למ״ר בעסקאות דומות", r.compsPerMeter !== undefined && money(r.compsPerMeter)],
            ])}
            {r.comps.length > 0 && (
              <div className="mt-5 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-start text-[#6a6a75]">
                      {["עסקאות דומות באזור", "מחיר", "מ״ר", "למ״ר"].map((h) => (
                        <th key={h} className="py-2 pe-4 text-start font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {r.comps.map((c, i) => (
                      <tr key={i} className="border-t border-[#ececf3] text-[#1c1c1c]">
                        <td className="py-2.5 pe-4 font-medium">{c.address || "—"}</td>
                        <td className="py-2.5 pe-4 tabular-nums">{c.price ? money(c.price) : "—"}</td>
                        <td className="py-2.5 pe-4 tabular-nums">{c.size ?? "—"}</td>
                        <td className="py-2.5 tabular-nums">{c.perMeter ? money(c.perMeter) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
      {r.notes && <p className="mt-6 max-w-3xl leading-8 text-[#595959] whitespace-pre-wrap">{r.notes}</p>}
      <p className="mt-6 text-xs leading-5 text-[#6a6a75]">הנתונים הם הערכה לפי המידע שהיה בזמן הכנת הדוח. הם אינם הבטחה לתשואה ואינם ייעוץ השקעות, משכנתאות או מס.</p>
    </section>
  );
}
