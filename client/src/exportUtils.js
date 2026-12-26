function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadCsv(filename, headers, rows) {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function getDueBadge(tx) {
  if (!tx || tx.status !== "approved" || !tx.dueDate) return null;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const due = new Date(tx.dueDate);
  const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const days = Math.round((dueStart.getTime() - todayStart.getTime()) / 86400000);

  if (days < 0) {
    const abs = Math.abs(days);
    return { type: "overdue", label: `OVERDUE (${abs}d)` };
  }
  if (days === 0) {
    return { type: "due_soon", label: "DUE TODAY" };
  }
  if (days <= 3) {
    return { type: "due_soon", label: `DUE IN ${days}d` };
  }
  return null;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function printTransactionReceipt(tx, { customerName, merchantName } = {}) {
  if (!tx) return;
  const amount = Number(tx.amount || 0);
  const paid = Number(tx.paidAmount || 0);
  const remaining = Math.max(0, amount - paid);
  const createdStr = tx.createdAt ? new Date(tx.createdAt).toLocaleString("en-IN") : "N/A";
  const dueStr = tx.dueDate ? new Date(tx.dueDate).toLocaleDateString("en-IN") : "N/A";
  const settledStr = tx.settledAt ? new Date(tx.settledAt).toLocaleString("en-IN") : "Not yet settled";
  const cust = customerName || tx.customer?.name || "Customer";
  const merch = merchantName || tx.merchant?.name || "Merchant";
  const statusLabel = (tx.status || "approved").toUpperCase();

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Smart Credit Receipt - ${escapeHtml(tx.reference || "TXN")}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #f8fafc; margin: 0; padding: 32px; color: #0f172a; }
    .receipt { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 32px; box-shadow: 0 8px 30px rgba(15,23,42,0.06); }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #e2e8f0; padding-bottom: 18px; margin-bottom: 20px; }
    .brand { font-size: 22px; font-weight: 800; color: #1d4ed8; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #eff6ff; color: #1d4ed8; }
    .amount-box { background: #f1f5f9; border-radius: 10px; padding: 18px; text-align: center; margin: 18px 0 22px; }
    .amount-box .val { font-size: 32px; font-weight: 800; color: #0f172a; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    td { padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
    td.label { color: #64748b; width: 42%; }
    td.value { text-align: right; font-weight: 600; }
    .note { margin-top: 18px; padding: 12px 14px; border-radius: 8px; background: #fef2f2; border: 1px solid #fecaca; font-size: 13px; color: #991b1b; }
    .footer { margin-top: 26px; font-size: 12px; color: #94a3b8; text-align: center; }
    .actions { text-align: center; margin-top: 22px; }
    button { background: #2563eb; color: #fff; border: none; padding: 10px 20px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
    @media print { body { background: #fff; padding: 0; } .receipt { box-shadow: none; border: none; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      <div>
        <div class="brand">Smart Credit</div>
        <div style="font-size: 13px; color: #64748b; margin-top: 4px;">Simulated Credit Transaction Receipt</div>
      </div>
      <div style="text-align: right;">
        <span class="badge">${escapeHtml(statusLabel)}</span>
        <div style="font-size: 12px; color: #64748b; margin-top: 6px;">Ref: ${escapeHtml(tx.reference || "N/A")}</div>
      </div>
    </div>
    <div class="amount-box">
      <div style="font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px;">Transaction Amount</div>
      <div class="val">₹${amount.toLocaleString("en-IN")}</div>
    </div>
    <table>
      <tr><td class="label">Description</td><td class="value">${escapeHtml(tx.description || "Credit purchase")}</td></tr>
      <tr><td class="label">Customer</td><td class="value">${escapeHtml(cust)}</td></tr>
      <tr><td class="label">Merchant</td><td class="value">${escapeHtml(merch)}</td></tr>
      <tr><td class="label">Transaction Date</td><td class="value">${escapeHtml(createdStr)}</td></tr>
      <tr><td class="label">Due Date</td><td class="value">${escapeHtml(dueStr)}</td></tr>
      <tr><td class="label">Paid Amount</td><td class="value">₹${paid.toLocaleString("en-IN")}</td></tr>
      <tr><td class="label">Remaining Balance</td><td class="value">₹${remaining.toLocaleString("en-IN")}</td></tr>
      <tr><td class="label">Settlement Status</td><td class="value">${escapeHtml((tx.settlementStatus || "pending").toUpperCase())}</td></tr>
      <tr><td class="label">Settled At</td><td class="value">${escapeHtml(settledStr)}</td></tr>
    </table>
    ${tx.disputeNote ? `<div class="note"><strong>Dispute Note${tx.disputeResolution ? ` (${escapeHtml(tx.disputeResolution.toUpperCase())})` : ""}:</strong> ${escapeHtml(tx.disputeNote)}</div>` : ""}
    <div class="actions">
      <button onclick="window.print()">Print / Save as PDF</button>
    </div>
    <div class="footer">Generated on ${escapeHtml(new Date().toLocaleString("en-IN"))} • Smart Credit Academic Demo Platform</div>
  </div>
</body>
</html>`;

  const win = window.open("", "_blank", "width=720,height=840");
  if (!win) {
    alert("Please allow pop-ups in your browser to view or print the receipt.");
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}

