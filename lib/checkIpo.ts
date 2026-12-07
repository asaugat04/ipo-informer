import axios from "axios";
import { prisma } from "./db";
import { env } from "./env";
import { Daum, IPOResponseDTO } from "./ipo.types";
import { log } from "./logger";
import { sendMail } from "./mailer";

interface IPO {
  title: string;
  payload: Daum;
}

const FIELDS: { label: string; key: keyof Daum }[] = [
  { label: "Symbol", key: "stockSymbol" },
  { label: "Sector", key: "sectorName" },
  { label: "Share Registrar", key: "shareRegistrar" },
  { label: "Price Per Unit", key: "pricePerUnit" },
  { label: "Min Units", key: "minUnits" },
  { label: "Max Units", key: "maxUnits" },
  { label: "Total Amount", key: "totalAmount" },
  { label: "Opening Date", key: "openingDateAD" },
  { label: "Closing Date", key: "closingDateAD" },
];

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]!);
}

function ipoTable(ipo: Daum): string {
  const rows = FIELDS.map(
    ({ label, key }) =>
      `<tr><td style="padding:4px 12px;border:1px solid #ddd;"><strong>${label}</strong></td><td style="padding:4px 12px;border:1px solid #ddd;">${escapeHtml(
        String(ipo[key] ?? ""),
      )}</td></tr>`,
  ).join("");
  return `<table style="border-collapse:collapse;margin:8px 0;">${rows}</table>`;
}

export async function fetchIposFromProvider(): Promise<IPO[]> {
  const url = env.IPO_PROVIDER_URL;

  const response = await axios.get<IPOResponseDTO>(url);
  const data = response.data;

  const filtered = data.result.data.filter(
    (r) =>
      r.status.toLocaleLowerCase() == "open" &&
      r.shareType.toLocaleLowerCase() == "ordinary",
  );

  return filtered.map((d) => ({ title: d.companyName, payload: d }));
}

export async function checkIPO() {
  log.info("Running checkIPO...");
  const ipos = await fetchIposFromProvider();
  if (!ipos || ipos.length === 0) {
    log.info("No IPOs found");
    return ipos;
  }
  const subscribers = await prisma.subscriber.findMany({
    where: { status: "CONFIRMED" },
    select: { email: true, unsubscribeToken: true },
  });

  log.info(`Notifying ${subscribers.length} subscribers of ${ipos.length} IPO(s)`);

  const baseUrl = env.APP_URL;

  await Promise.all(
    ipos.flatMap((ipo) => {
      const subject = `New IPO: ${ipo.title}`;
      const table = ipoTable(ipo.payload);

      return subscribers.map((s) => {
        const unsubscribeUrl = `${baseUrl}/api/unsubscribe?token=${s.unsubscribeToken}`;
        const html = `<p>There is a new IPO: <strong>${ipo.title}</strong></p>${table}<p><a href="${unsubscribeUrl}">Unsubscribe</a></p>`;

        return sendMail(s.email, subject, html).catch((err) =>
          log.error(`Failed to notify ${s.email}`, err),
        );
      });
    }),
  );

  return ipos;
}
