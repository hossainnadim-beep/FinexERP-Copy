import { withCompany } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";

export async function getMushak63Invoice(actor: Actor, documentId: string) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const [company, doc] = await Promise.all([
      tx.company.findUniqueOrThrow({
        where: { id: actor.companyId },
      }),
      tx.document.findFirst({
        where: { id: documentId, companyId: actor.companyId },
        include: {
          customer: true,
          lines: {
            include: { item: true, taxCode: { include: { rates: true } } },
            orderBy: { lineNo: "asc" },
          },
          taxLines: {
            include: { taxCode: true },
          },
        },
      }),
    ]);

    if (!doc) throw notFound("Invoice document not found.");

    // Match tax details for each line
    const lines = doc.lines.map((l) => {
      const vatTaxLine = doc.taxLines.find((tl) => tl.lineNo === l.lineNo && tl.component === "VAT");
      const sdTaxLine = doc.taxLines.find((tl) => tl.lineNo === l.lineNo && tl.component === "SD");

      const qty = Number(l.quantity);
      const unitPrice = Number(l.unitPrice);
      const netAmount = vatTaxLine ? Number(vatTaxLine.baseAmount) : Number(l.amount);
      const vatRate = vatTaxLine ? Number(vatTaxLine.rateApplied) : 0;
      const vatAmount = vatTaxLine ? Number(vatTaxLine.amount) : 0;
      const sdRate = sdTaxLine ? Number(sdTaxLine.rateApplied) : 0;
      const sdAmount = sdTaxLine ? Number(sdTaxLine.amount) : 0;
      const totalAmount = netAmount + sdAmount + vatAmount;

      return {
        lineNo: l.lineNo,
        itemCode: l.item?.sku || "",
        description: l.description || l.item?.name || "Goods / Services",
        quantity: qty.toFixed(2),
        unitPrice: unitPrice.toFixed(2),
        netAmount: netAmount.toFixed(2),
        sdRate: sdRate > 0 ? `${sdRate}%` : "—",
        sdAmount: sdAmount.toFixed(2),
        vatRate: vatRate > 0 ? `${vatRate}%` : "—",
        vatAmount: vatAmount.toFixed(2),
        totalAmount: totalAmount.toFixed(2),
      };
    });

    const totalNet = lines.reduce((acc, l) => acc + Number(l.netAmount), 0);
    const totalSd = lines.reduce((acc, l) => acc + Number(l.sdAmount), 0);
    const totalVat = lines.reduce((acc, l) => acc + Number(l.vatAmount), 0);
    const grandTotal = totalNet + totalSd + totalVat;

    return {
      company: {
        name: company.name,
        bin: company.bin || "Not Registered",
        address: company.address || "Dhaka, Bangladesh",
        phone: company.phone || "",
        email: company.email || "",
        vatCircle: company.vatCircle || "",
      },
      buyer: {
        name: doc.customer?.name || "Cash Customer",
        bin: doc.customer?.bin || "Unregistered",
        tin: doc.customer?.tin || "",
        address: doc.billingAddress || doc.customer?.billingAddress || "Bangladesh",
        destination: doc.billingAddress || doc.customer?.billingAddress || "Bangladesh",
      },
      invoice: {
        id: doc.id,
        docNo: doc.docNo,
        date: toISODate(doc.docDate),
        issueTime: doc.createdAt.toISOString().slice(11, 16),
        vehicleTypeAndNo: doc.referenceNo || "Direct Delivery",
        status: doc.status,
      },
      lines,
      totals: {
        net: totalNet.toFixed(2),
        sd: totalSd.toFixed(2),
        vat: totalVat.toFixed(2),
        grandTotal: grandTotal.toFixed(2),
        currency: company.homeCurrency,
      },
    };
  });
}

export async function getMushak61PurchaseRegister(
  actor: Actor,
  filter: { fromDate?: string; toDate?: string } = {},
) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId } });

    const where: Record<string, unknown> = {
      companyId: actor.companyId,
      type: { in: ["BILL", "VENDOR_CREDIT"] },
      status: { not: "VOID" },
    };

    if (filter.fromDate) {
      where.docDate = { ...(where.docDate as object || {}), gte: parseISODate(filter.fromDate, "from date") };
    }
    if (filter.toDate) {
      where.docDate = { ...(where.docDate as object || {}), lte: parseISODate(filter.toDate, "to date") };
    }

    const bills = await tx.document.findMany({
      where,
      include: {
        vendor: true,
        lines: {
          include: { item: true, taxCode: true },
          orderBy: { lineNo: "asc" },
        },
        taxLines: true,
      },
      orderBy: [{ docDate: "asc" }, { docNo: "asc" }],
    });

    const entries = [];
    let sl = 1;
    for (const b of bills) {
      const isCredit = b.type === "VENDOR_CREDIT";
      const sign = isCredit ? -1 : 1;

      for (const l of b.lines) {
        const vatLine = b.taxLines.find((tl) => tl.lineNo === l.lineNo && tl.component === "VAT");
        const sdLine = b.taxLines.find((tl) => tl.lineNo === l.lineNo && tl.component === "SD");

        const qty = Number(l.quantity) * sign;
        const net = (vatLine ? Number(vatLine.baseAmount) : Number(l.amount)) * sign;
        const sd = (sdLine ? Number(sdLine.amount) : 0) * sign;
        const vat = (vatLine ? Number(vatLine.amount) : 0) * sign;
        const isRebatable = vatLine ? vatLine.isRebatable : (l.taxRebatable ?? true);
        const total = net + sd + vat;

        entries.push({
          sl: sl++,
          date: toISODate(b.docDate),
          challanOrBillNo: b.docNo,
          vendorName: b.vendor?.name || "Vendor",
          vendorBin: b.vendor?.bin || b.vendor?.tin || "Unregistered",
          vendorAddress: b.vendor?.address || "",
          itemDescription: l.description || l.item?.name || "Goods/Services",
          quantity: qty.toFixed(2),
          netValue: net.toFixed(2),
          sdAmount: sd.toFixed(2),
          vatAmount: vat.toFixed(2),
          isRebatable,
          totalAmount: total.toFixed(2),
        });
      }
    }

    const totalNet = entries.reduce((acc, e) => acc + Number(e.netValue), 0);
    const totalSd = entries.reduce((acc, e) => acc + Number(e.sdAmount), 0);
    const totalVat = entries.reduce((acc, e) => acc + Number(e.vatAmount), 0);
    const rebatableVat = entries.filter((e) => e.isRebatable).reduce((acc, e) => acc + Number(e.vatAmount), 0);
    const nonRebatableVat = totalVat - rebatableVat;
    const grandTotal = entries.reduce((acc, e) => acc + Number(e.totalAmount), 0);

    return {
      company: {
        name: company.name,
        bin: company.bin || "Not Registered",
        address: company.address || "Bangladesh",
      },
      period: {
        fromDate: filter.fromDate || "Earliest",
        toDate: filter.toDate || "Latest",
      },
      entries,
      totals: {
        net: totalNet.toFixed(2),
        sd: totalSd.toFixed(2),
        vat: totalVat.toFixed(2),
        rebatableVat: rebatableVat.toFixed(2),
        nonRebatableVat: nonRebatableVat.toFixed(2),
        grandTotal: grandTotal.toFixed(2),
        currency: company.homeCurrency,
      },
    };
  });
}

export async function getMushak62SalesRegister(
  actor: Actor,
  filter: { fromDate?: string; toDate?: string } = {},
) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId } });

    const where: Record<string, unknown> = {
      companyId: actor.companyId,
      type: { in: ["INVOICE", "CREDIT_NOTE"] },
      status: { not: "VOID" },
    };

    if (filter.fromDate) {
      where.docDate = { ...(where.docDate as object || {}), gte: parseISODate(filter.fromDate, "from date") };
    }
    if (filter.toDate) {
      where.docDate = { ...(where.docDate as object || {}), lte: parseISODate(filter.toDate, "to date") };
    }

    const invoices = await tx.document.findMany({
      where,
      include: {
        customer: true,
        lines: {
          include: { item: true, taxCode: true },
          orderBy: { lineNo: "asc" },
        },
        taxLines: true,
      },
      orderBy: [{ docDate: "asc" }, { docNo: "asc" }],
    });

    const entries = [];
    let sl = 1;
    for (const inv of invoices) {
      const isCredit = inv.type === "CREDIT_NOTE";
      const sign = isCredit ? -1 : 1;

      for (const l of inv.lines) {
        const vatLine = inv.taxLines.find((tl) => tl.lineNo === l.lineNo && tl.component === "VAT");
        const sdLine = inv.taxLines.find((tl) => tl.lineNo === l.lineNo && tl.component === "SD");

        const qty = Number(l.quantity) * sign;
        const net = (vatLine ? Number(vatLine.baseAmount) : Number(l.amount)) * sign;
        const sd = (sdLine ? Number(sdLine.amount) : 0) * sign;
        const vat = (vatLine ? Number(vatLine.amount) : 0) * sign;
        const total = net + sd + vat;

        entries.push({
          sl: sl++,
          date: toISODate(inv.docDate),
          invoiceNo: inv.docNo,
          customerName: inv.customer?.name || "Cash Customer",
          customerBin: inv.customer?.bin || inv.customer?.tin || "Unregistered",
          customerAddress: inv.billingAddress || inv.customer?.billingAddress || "",
          itemDescription: l.description || l.item?.name || "Goods/Services",
          quantity: qty.toFixed(2),
          netValue: net.toFixed(2),
          sdAmount: sd.toFixed(2),
          vatAmount: vat.toFixed(2),
          totalAmount: total.toFixed(2),
        });
      }
    }

    const totalNet = entries.reduce((acc, e) => acc + Number(e.netValue), 0);
    const totalSd = entries.reduce((acc, e) => acc + Number(e.sdAmount), 0);
    const totalVat = entries.reduce((acc, e) => acc + Number(e.vatAmount), 0);
    const grandTotal = entries.reduce((acc, e) => acc + Number(e.totalAmount), 0);

    return {
      company: {
        name: company.name,
        bin: company.bin || "Not Registered",
        address: company.address || "Bangladesh",
      },
      period: {
        fromDate: filter.fromDate || "Earliest",
        toDate: filter.toDate || "Latest",
      },
      entries,
      totals: {
        net: totalNet.toFixed(2),
        sd: totalSd.toFixed(2),
        vat: totalVat.toFixed(2),
        grandTotal: grandTotal.toFixed(2),
        currency: company.homeCurrency,
      },
    };
  });
}

export async function getMushak66Certificate(actor: Actor, certificateId: string) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const cert = await tx.taxCertificate.findFirst({
      where: { id: certificateId, companyId: actor.companyId },
      include: {
        company: true,
        challan: true,
        withholding: {
          include: {
            vendor: true,
            customer: true,
            category: true,
            payment: true,
            target: true,
          },
        },
      },
    });

    if (!cert) throw notFound("Withholding certificate not found.");

    const company = cert.company;
    const w = cert.withholding;

    const isDeductedByUs = w.direction === "DEDUCTED_BY_US";
    const issuer = isDeductedByUs
      ? {
          name: company.name,
          bin: company.bin || "Not Registered",
          address: company.address || "Dhaka, Bangladesh",
          phone: company.phone || "",
        }
      : {
          name: w.customer?.name || "Customer",
          bin: w.customer?.bin || w.customer?.tin || "Unregistered",
          address: w.customer?.billingAddress || "Bangladesh",
          phone: w.customer?.phone || "",
        };

    const supplier = isDeductedByUs
      ? {
          name: w.vendor?.name || "Supplier",
          bin: w.vendor?.bin || w.vendor?.tin || "Unregistered",
          address: w.vendor?.address || "Bangladesh",
          phone: w.vendor?.phone || "",
        }
      : {
          name: company.name,
          bin: company.bin || "Not Registered",
          address: company.address || "Dhaka, Bangladesh",
          phone: company.phone || "",
        };

    return {
      id: cert.id,
      certificateNo: cert.certificateNo || "Pending Certificate No",
      issueDate: cert.issueDate ? toISODate(cert.issueDate) : toISODate(new Date()),
      status: cert.status,
      kind: w.kind,
      direction: w.direction,
      issuer,
      supplier,
      deduction: {
        billNo: w.target.docNo,
        billDate: toISODate(w.target.docDate),
        paymentNo: w.payment.docNo,
        paymentDate: toISODate(w.taxDate),
        baseAmount: w.baseAmount.toFixed(2),
        rateApplied: `${w.rateApplied.toFixed()}%`,
        withheldAmount: w.amount.toFixed(2),
        categoryName: w.category?.name || "Standard VDS",
        currency: company.homeCurrency,
      },
      challan: {
        challanNo: cert.challan?.challanNo || cert.challanNo || "—",
        challanDate: cert.challan?.challanDate
          ? toISODate(cert.challan.challanDate)
          : cert.challanDate
          ? toISODate(cert.challanDate)
          : "—",
        bankName: cert.challan?.bankName || "Sonali Bank PLC",
        branchName: cert.challan?.branchName || "",
        economicCode: cert.challan?.economicCode || "1/1133/0010/0311",
      },
    };
  });
}
