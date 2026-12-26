import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldCheck, RefreshCw, LogOut, Trash2, AlertTriangle, Download, Zap, Bell, Flag, FileText, History } from "lucide-react";
import api from "./api";
import { downloadCsv, getDueBadge, printTransactionReceipt } from "./exportUtils";

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState({ users: [], transactions: [], auditLogs: [], stats: {} });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [filterRole, setFilterRole] = useState("all"); // 'all', 'customer', 'merchant'
  const [searchQuery, setSearchQuery] = useState("");
  const [txFilter, setTxFilter] = useState("all"); // 'all', 'disputed', 'overdue'
  const [selectedUser, setSelectedUser] = useState(null);
  const [limitModalUser, setLimitModalUser] = useState(null);
  const [newCreditLimit, setNewCreditLimit] = useState("");
  const [activeDocIndex, setActiveDocIndex] = useState(0);
  const [imgError, setImgError] = useState(false);
  const [deleteModalUser, setDeleteModalUser] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [jobBusy, setJobBusy] = useState("");
  const [disputeModalTx, setDisputeModalTx] = useState(null); // { tx, mode: 'flag' | 'resolve' }
  const [disputeNote, setDisputeNote] = useState("");
  const [disputeResolution, setDisputeResolution] = useState("refunded");
  const [disputeBusy, setDisputeBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api.get("/admin/dashboard");
      setData(r.data);
      // If modal is open, refresh selected user
      if (selectedUser) {
        const updated = (r.data.users || []).find((u) => u._id === selectedUser._id);
        if (updated) setSelectedUser(updated);
      }
    } catch (e) {
      setError(e.response?.data?.message || "Unable to load admin dashboard");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updateKyc = async (id, status) => {
    try {
      setError("");
      setSuccess("");
      await api.patch(`/admin/user/${id}/kyc`, { status });
      setSuccess(`KYC status updated to "${status}" successfully!`);
      await load();
      if (selectedUser && selectedUser._id === id) {
        setSelectedUser((prev) => ({ ...prev, kycStatus: status }));
      }
    } catch (e) {
      console.error("KYC update error:", e);
      setError(e.response?.data?.message || "Unable to update KYC");
    }
  };

  const updateCreditLimit = async (e) => {
    e.preventDefault();
    if (!limitModalUser) return;
    try {
      setError("");
      setSuccess("");
      await api.patch(`/admin/user/${limitModalUser._id}/limit`, {
        creditLimit: Number(newCreditLimit),
      });
      setSuccess(`Credit limit updated to ₹${Number(newCreditLimit).toLocaleString()} for ${limitModalUser.name}`);
      setLimitModalUser(null);
      await load();
    } catch (e) {
      setError(e.response?.data?.message || "Unable to update credit limit");
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteModalUser) return;
    setDeleting(true);
    setError("");
    setSuccess("");
    try {
      const res = await api.delete(`/admin/user/${deleteModalUser._id}`);
      setSuccess(res.data?.message || `${deleteModalUser.role === "merchant" ? "Merchant" : "Customer"} deleted successfully.`);
      if (selectedUser && selectedUser._id === deleteModalUser._id) {
        setSelectedUser(null);
      }
      if (limitModalUser && limitModalUser._id === deleteModalUser._id) {
        setLimitModalUser(null);
      }
      setDeleteModalUser(null);
      await load();
    } catch (e) {
      console.error("Delete user error:", e);
      setError(e.response?.data?.message || "Unable to delete user");
    } finally {
      setDeleting(false);
    }
  };

  const handleRunAutoSettlement = async () => {
    setJobBusy("settlement");
    setError("");
    setSuccess("");
    try {
      const res = await api.post("/admin/auto-settlement/run", {});
      setSuccess(res.data?.message || "Auto settlement completed.");
      await load();
    } catch (e) {
      setError(e.response?.data?.message || "Failed to trigger auto settlement.");
    } finally {
      setJobBusy("");
    }
  };

  const handleSendReminders = async () => {
    setJobBusy("reminders");
    setError("");
    setSuccess("");
    try {
      const res = await api.post("/admin/reminders/run", {});
      setSuccess(res.data?.message || "Due-date reminders processed.");
      await load();
    } catch (e) {
      setError(e.response?.data?.message || "Failed to send due-date reminders.");
    } finally {
      setJobBusy("");
    }
  };

  const handleSubmitDisputeModal = async (e) => {
    e.preventDefault();
    if (!disputeModalTx) return;
    setDisputeBusy(true);
    setError("");
    setSuccess("");
    try {
      if (disputeModalTx.mode === "flag") {
        await api.patch(`/admin/transaction/${disputeModalTx.tx._id}/dispute`, {
          note: disputeNote.trim() || "Admin marked disputed",
        });
        setSuccess(`Transaction ${disputeModalTx.tx.reference} marked as disputed. Customer & merchant notified.`);
      } else {
        const res = await api.patch(`/admin/transaction/${disputeModalTx.tx._id}/dispute/resolve`, {
          resolution: disputeResolution,
          note: disputeNote.trim(),
        });
        setSuccess(res.data?.message || "Dispute resolved.");
      }
      setDisputeModalTx(null);
      setDisputeNote("");
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Dispute action failed.");
    } finally {
      setDisputeBusy(false);
    }
  };

  const openDocViewer = async (user) => {
    setSelectedUser(user);
    setActiveDocIndex(0);
    setImgError(false);
    try {
      const res = await api.get(`/admin/user/${user._id}/kyc-documents`);
      if (res.data && Array.isArray(res.data.kycDocuments)) {
        setSelectedUser((prev) => (prev?._id === user._id ? { ...prev, ...res.data } : prev));
      }
    } catch (e) {
      console.log("Using cached user KYC documents:", e?.message);
    }
  };

  const logout = () => {
    localStorage.clear();
    navigate("/");
  };

  const getFileUrl = (doc) => {
    if (!doc) return "";
    if (typeof doc === "string") return doc;
    if (doc.dataUrl) return doc.dataUrl;
    if (doc.url && (doc.url.startsWith("data:") || doc.url.startsWith("http://") || doc.url.startsWith("https://") || doc.url.startsWith("blob:"))) {
      return doc.url;
    }
    let rawUrl = doc.url || (doc.filename ? `/uploads/kyc/${doc.filename}` : "");
    if (!rawUrl) return "";
    let apiBase = (import.meta.env.VITE_API_URL || api.defaults?.baseURL || "").trim();
    if (!apiBase || apiBase.startsWith("/") || (apiBase.includes("localhost") && window.location.hostname !== "localhost")) {
      apiBase = window.location.origin;
    }
    const backendBase = apiBase.replace(/\/api\/?$/, "");
    return `${backendBase}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
  };

  const s = data.stats || {};
  const users = data.users || [];

  const [userRoleFilter, setUserRoleFilter] = useState("all"); // 'all', 'customer', 'merchant'

  // Filter pending KYC users (both merchants and customers)
  const pendingKycUsers = users.filter((u) => {
    const isPending = u.kycStatus === "pending";
    if (filterRole === "customer") return isPending && u.role === "customer";
    if (filterRole === "merchant") return isPending && u.role === "merchant";
    return isPending;
  });

  // Filter registered users by search and role filter
  const filteredUsers = users.filter((u) => {
    const matchesRole = userRoleFilter === "all" || u.role === userRoleFilter;
    const matchesSearch =
      !searchQuery ||
      (u.name && u.name.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (u.email && u.email.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (u.phone && u.phone.includes(searchQuery));
    return matchesRole && matchesSearch;
  });

  return (
    <div className="dashboard">
      <header className="topbar">
        <div>
          <div className="brand" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <div className="logo-box" style={{ width: "24px", height: "24px", borderRadius: "6px" }}>
              <ShieldCheck size={14} color="#fff" />
            </div>
            SmartCredit
          </div>
          <h1>Admin Dashboard</h1>
          <p className="muted">System administration & KYC Verification</p>
        </div>
        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
          <button className="secondary small" onClick={handleRunAutoSettlement} disabled={Boolean(jobBusy)}>
            <Zap size={14} style={{ marginRight: "4px" }} /> {jobBusy === "settlement" ? "Running..." : "Run Auto-Settlement"}
          </button>
          <button className="secondary small" onClick={handleSendReminders} disabled={Boolean(jobBusy)}>
            <Bell size={14} style={{ marginRight: "4px" }} /> {jobBusy === "reminders" ? "Sending..." : "Send Due Reminders"}
          </button>
          <button className="secondary small" onClick={load} disabled={loading}>
            <RefreshCw size={14} style={{ marginRight: "4px" }} /> {loading ? "Refreshing..." : "Refresh"}
          </button>
          <button className="danger small" onClick={logout}>
            <LogOut size={14} style={{ marginRight: "4px" }} /> Logout
          </button>
        </div>
      </header>

      {error && (
        <div className="alert error" style={{ width: "86%", margin: "20px auto 0" }}>
          {error}
        </div>
      )}
      {success && (
        <div className="alert success" style={{ width: "86%", margin: "20px auto 0" }}>
          {success}
        </div>
      )}

      {/* Stats Cards */}
      <div className="cards">
        <div
          onClick={() => setUserRoleFilter("customer")}
          style={{ cursor: "pointer" }}
          title="Click to view all customers"
        >
          <Card title="Customers" value={s.customers || 0} sub="Registered customers (click to view)" />
        </div>
        <div
          onClick={() => setUserRoleFilter("merchant")}
          style={{ cursor: "pointer" }}
          title="Click to view all merchants"
        >
          <Card title="Merchants" value={s.merchants || 0} sub="Registered merchants (click to view)" />
        </div>
        <div
          onClick={() => setFilterRole("all")}
          style={{ cursor: "pointer" }}
          title="Click to view pending KYC"
        >
          <Card
            title="Pending KYC"
            value={s.pendingKyc || users.filter((u) => u.kycStatus === "pending").length}
            sub="Merchants & Customers awaiting review"
          />
        </div>
        <Card
          title="Total Sales"
          value={`₹${Number(s.totalSales || 0).toLocaleString()}`}
          sub="Platform transaction volume"
        />
        <div onClick={() => setTxFilter("disputed")} style={{ cursor: "pointer" }} title="View disputed transactions">
          <Card
            title="Disputed"
            value={s.disputedCount || 0}
            sub="Open disputes (click to filter)"
          />
        </div>
        <div onClick={() => setTxFilter("overdue")} style={{ cursor: "pointer" }} title="View overdue transactions">
          <Card
            title="Overdue"
            value={s.overdueCount || 0}
            sub="Past due date (click to filter)"
          />
        </div>
        <div onClick={() => setUserRoleFilter("customer")} style={{ cursor: "pointer" }} title="View customers">
          <Card
            title="Credit Disabled"
            value={s.disabledCustomers || 0}
            sub="Unpaid over 5 days"
          />
        </div>
      </div>

      {/* KYC Verification Queue for Both Merchants and Customers */}
      <section className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "18px" }}>
          <div>
            <h2>KYC Verification Queue</h2>
            <p className="muted" style={{ margin: 0 }}>
              Review, inspect uploaded documents, and approve or reject KYC submissions for customers and merchants.
            </p>
          </div>
          <div className="tab-filters">
            <button
              className={`filter-btn ${filterRole === "all" ? "active" : ""}`}
              onClick={() => setFilterRole("all")}
            >
              All Pending ({users.filter((u) => u.kycStatus === "pending").length})
            </button>
            <button
              className={`filter-btn ${filterRole === "customer" ? "active" : ""}`}
              onClick={() => setFilterRole("customer")}
            >
              Customers ({users.filter((u) => u.kycStatus === "pending" && u.role === "customer").length})
            </button>
            <button
              className={`filter-btn ${filterRole === "merchant" ? "active" : ""}`}
              onClick={() => setFilterRole("merchant")}
            >
              Merchants ({users.filter((u) => u.kycStatus === "pending" && u.role === "merchant").length})
            </button>
          </div>
        </div>

        {pendingKycUsers.length ? (
          pendingKycUsers.map((u) => {
            const docCount = u.kycDocuments?.length || 0;
            return (
              <div className="list-row kyc-row" key={u._id}>
                <div className="kyc-user-info">
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <b>{u.name}</b>
                    <span className={`badge badge-${u.role}`}>{u.role.toUpperCase()}</span>
                    <span className={`badge badge-${u.kycStatus}`}>{u.kycStatus.toUpperCase()}</span>
                  </div>
                  <p>{u.email} {u.phone ? `• ${u.phone}` : ""}</p>
                  <small>
                    📁 {docCount > 0 ? `${docCount} document(s) uploaded` : "No document file uploaded yet"}
                    {u.address ? ` • ${u.address}` : ""}
                  </small>
                </div>

                <div className="row-actions">
                  <button
                    className="secondary small btn-view-doc"
                    onClick={() => openDocViewer(u)}
                    title="View uploaded KYC documents"
                  >
                    📄 View Documents ({docCount})
                  </button>
                  <button
                    className="primary small btn-approve"
                    onClick={() => updateKyc(u._id, "approved")}
                    title="Approve KYC verification"
                  >
                    ✓ Approve
                  </button>
                  <button
                    className="danger small btn-reject"
                    onClick={() => updateKyc(u._id, "rejected")}
                    title="Reject KYC verification"
                  >
                    ✕ Reject
                  </button>
                  {u.role !== "admin" && (
                    <button
                      className="danger small btn-delete"
                      onClick={() => setDeleteModalUser(u)}
                      title={`Delete ${u.role === "merchant" ? "Merchant" : "Customer"}`}
                    >
                      <Trash2 size={14} style={{ marginRight: "4px" }} /> Delete {u.role === "merchant" ? "Merchant" : "Customer"}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <p className="muted" style={{ padding: "16px 0" }}>
            No pending KYC verifications in this category. All up to date!
          </p>
        )}
      </section>

      {/* Registered Users Section */}
      <section className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "18px" }}>
          <div>
            <h2>User Management ({filteredUsers.length})</h2>
            <p className="muted" style={{ margin: 0 }}>
              Manage customer & merchant accounts, KYC statuses, documents, credit limits, and deletions.
            </p>
          </div>
          <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
            <div className="tab-filters">
              <button
                className={`filter-btn ${userRoleFilter === "all" ? "active" : ""}`}
                onClick={() => setUserRoleFilter("all")}
              >
                All Users ({users.length})
              </button>
              <button
                className={`filter-btn ${userRoleFilter === "customer" ? "active" : ""}`}
                onClick={() => setUserRoleFilter("customer")}
              >
                Customers ({users.filter((u) => u.role === "customer").length})
              </button>
              <button
                className={`filter-btn ${userRoleFilter === "merchant" ? "active" : ""}`}
                onClick={() => setUserRoleFilter("merchant")}
              >
                Merchants ({users.filter((u) => u.role === "merchant").length})
              </button>
            </div>
            <input
              type="text"
              className="search-input"
              placeholder="Search user by name, email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ minWidth: "220px" }}
            />
          </div>
        </div>

        {filteredUsers.length ? (
          filteredUsers.map((u) => {
            const docCount = u.kycDocuments?.length || 0;
            return (
              <div className="list-row" key={u._id}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <b>{u.name}</b>
                    <span className={`badge badge-${u.role}`}>{u.role.toUpperCase()}</span>
                    <span className={`badge badge-${u.kycStatus || "pending"}`}>
                      {(u.kycStatus || "pending").toUpperCase()}
                    </span>
                    {u.role === "customer" && u.creditDisabled && (
                      <span className="badge badge-rejected" title={u.creditDisabledReason || "Disabled for credit purchases"}>
                        CREDIT DISABLED
                      </span>
                    )}
                  </div>
                  <p>{u.email} {u.phone ? `• ${u.phone}` : ""}</p>
                  {u.role === "customer" && (
                    <small>
                      Credit Limit: ₹{Number(u.creditLimit || 0).toLocaleString()}
                      {u.creditDisabled && u.creditDisabledReason ? (
                        <span style={{ color: "#991b1b", display: "block", marginTop: "2px" }}>
                          {u.creditDisabledReason}
                        </span>
                      ) : null}
                    </small>
                  )}
                </div>

                <div className="row-actions">
                  <button
                    className="secondary small"
                    onClick={() => openDocViewer(u)}
                    title="View uploaded KYC documents"
                  >
                    📄 View Docs ({docCount})
                  </button>

                  {u.role === "customer" && (
                    <button
                      className="secondary small"
                      onClick={() => {
                        setLimitModalUser(u);
                        setNewCreditLimit(u.creditLimit || 0);
                      }}
                      title="Set Customer Credit Limit"
                    >
                      💳 Set Limit
                    </button>
                  )}

                  {u.kycStatus !== "approved" && (
                    <button
                      className="primary small btn-approve"
                      onClick={() => updateKyc(u._id, "approved")}
                      title="Approve KYC"
                    >
                      ✓ Approve
                    </button>
                  )}

                  {u.kycStatus !== "rejected" && (
                    <button
                      className="danger small btn-reject"
                      onClick={() => updateKyc(u._id, "rejected")}
                      title="Reject KYC"
                    >
                      ✕ Reject
                    </button>
                  )}

                  {u.role !== "admin" && (
                    <button
                      className="danger small btn-delete"
                      onClick={() => setDeleteModalUser(u)}
                      title={`Delete ${u.role === "merchant" ? "Merchant" : "Customer"}`}
                    >
                      <Trash2 size={14} style={{ marginRight: "4px" }} /> Delete {u.role === "merchant" ? "Merchant" : "Customer"}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <p className="muted" style={{ padding: "16px 0" }}>No users found matching current filters.</p>
        )}
      </section>

      {/* Recent Transactions & Dispute Management */}
      <section className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "18px" }}>
          <div>
            <h2 style={{ margin: 0 }}>Recent Platform Transactions</h2>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Monitor platform credit sales, overdue bills, and resolve disputes.
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <div className="tab-filters">
              <button className={`filter-btn ${txFilter === "all" ? "active" : ""}`} onClick={() => setTxFilter("all")}>
                All ({data.transactions?.length || 0})
              </button>
              <button className={`filter-btn ${txFilter === "disputed" ? "active" : ""}`} onClick={() => setTxFilter("disputed")}>
                Disputed ({(data.transactions || []).filter((t) => t.status === "disputed").length})
              </button>
              <button className={`filter-btn ${txFilter === "overdue" ? "active" : ""}`} onClick={() => setTxFilter("overdue")}>
                Overdue ({(data.transactions || []).filter((t) => getDueBadge(t)?.type === "overdue").length})
              </button>
            </div>
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                downloadCsv(
                  "platform-users.csv",
                  ["Name", "Email", "Role", "KYC Status", "Email Verified", "Credit Limit (INR)", "Auto Settlement"],
                  users.map((u) => [
                    u.name || "",
                    u.email || "",
                    u.role || "",
                    u.kycStatus || "",
                    u.emailVerified ? "Yes" : "No",
                    u.creditLimit || 0,
                    u.autoSettlementEnabled ? "Enabled" : "Disabled",
                  ])
                )
              }
            >
              <Download size={14} style={{ marginRight: "4px" }} /> Users CSV
            </button>
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                downloadCsv(
                  "platform-transactions.csv",
                  ["Reference", "Date", "Due Date", "Customer", "Merchant", "Description", "Amount (INR)", "Paid (INR)", "Status", "Settlement", "Dispute Note", "Resolution"],
                  (data.transactions || []).map((t) => [
                    t.reference || "",
                    t.createdAt ? new Date(t.createdAt).toLocaleString("en-IN") : "",
                    t.dueDate ? new Date(t.dueDate).toLocaleDateString("en-IN") : "",
                    t.customer?.name || "",
                    t.merchant?.name || "",
                    t.description || "",
                    t.amount || 0,
                    t.paidAmount || 0,
                    t.status || "",
                    t.settlementStatus || "",
                    t.disputeNote || "",
                    t.disputeResolution || "",
                  ])
                )
              }
            >
              <Download size={14} style={{ marginRight: "4px" }} /> Transactions CSV
            </button>
          </div>
        </div>
        {(() => {
          const filteredTx = (data.transactions || []).filter((t) => {
            if (txFilter === "disputed") return t.status === "disputed";
            if (txFilter === "overdue") return getDueBadge(t)?.type === "overdue";
            return true;
          });
          if (!filteredTx.length) {
            return <p className="muted">No transactions match the current filter.</p>;
          }
          return filteredTx.map((t, i) => {
            const dueBadge = getDueBadge(t);
            return (
              <div className="list-row" key={t._id || i} style={{ flexWrap: "wrap", gap: "12px" }}>
                <div>
                  <b>{t.reference || "Transaction"}</b>
                  <p>
                    {t.customer?.name || "Customer"} → {t.merchant?.name || "Merchant"}
                    {t.description ? ` • ${t.description}` : ""}
                  </p>
                  <small>
                    {new Date(t.createdAt).toLocaleString()}
                    {t.dueDate ? ` • Due: ${new Date(t.dueDate).toLocaleDateString("en-IN")}` : ""}
                  </small>
                  {t.disputeNote && (
                    <div style={{ fontSize: "12px", color: "#991b1b", marginTop: "4px" }}>
                      Dispute{t.disputeRaisedBy ? ` by ${t.disputeRaisedBy}` : ""}{t.disputeResolution ? ` (${t.disputeResolution.toUpperCase()})` : ""}: {t.disputeNote}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: "right" }}>
                  <strong>₹{Number(t.amount || 0).toLocaleString()}</strong>
                  <div style={{ marginTop: "4px", display: "flex", gap: "6px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    {dueBadge && (
                      <span className={`badge ${dueBadge.type === "overdue" ? "badge-rejected" : "badge-pending"}`}>
                        {dueBadge.label}
                      </span>
                    )}
                    <span className={`badge badge-${t.status}`}>{t.status?.toUpperCase()}</span>
                  </div>
                  <div style={{ marginTop: "8px", display: "flex", gap: "6px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => printTransactionReceipt(t)}
                    >
                      <FileText size={13} style={{ marginRight: "4px" }} /> Receipt
                    </button>
                    {t.status === "disputed" ? (
                      <button
                        type="button"
                        className="primary small"
                        onClick={() => {
                          setDisputeModalTx({ tx: t, mode: "resolve" });
                          setDisputeResolution("refunded");
                          setDisputeNote("");
                        }}
                      >
                        Resolve Dispute
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="danger small"
                        onClick={() => {
                          setDisputeModalTx({ tx: t, mode: "flag" });
                          setDisputeNote("");
                        }}
                      >
                        <Flag size={13} style={{ marginRight: "4px" }} /> Dispute
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          });
        })()}
      </section>

      {/* Admin Audit Log */}
      <section className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", flexWrap: "wrap", gap: "8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <History size={18} color="#2563eb" />
            <h2 style={{ margin: 0 }}>Admin Audit Log</h2>
          </div>
          <span className="muted" style={{ fontSize: "13px" }}>
            {data.auditLogs?.length || 0} recent event(s)
          </span>
        </div>
        {data.auditLogs?.length ? (
          data.auditLogs.map((log, i) => (
            <div className="list-row" key={log._id || i} style={{ flexWrap: "wrap", gap: "10px" }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span className="badge badge-approved" style={{ fontSize: "11px" }}>
                    {log.action}
                  </span>
                  <b>{log.targetLabel || log.targetType}</b>
                </div>
                <small>
                  By {log.actorName || "System"}{log.actorEmail ? ` (${log.actorEmail})` : ""} •{" "}
                  {log.createdAt ? new Date(log.createdAt).toLocaleString("en-IN") : ""}
                </small>
              </div>
              <div style={{ textAlign: "right", maxWidth: "360px", fontSize: "12px", color: "#475569" }}>
                {log.details && Object.keys(log.details).length > 0
                  ? Object.entries(log.details)
                      .filter(([, v]) => v !== undefined && v !== null && typeof v !== "object")
                      .slice(0, 4)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(" • ")
                  : ""}
              </div>
            </div>
          ))
        ) : (
          <p className="muted">No audit events recorded yet.</p>
        )}
      </section>

      {/* Dispute Flag / Resolve Modal */}
      {disputeModalTx && (
        <div className="modal-overlay" onClick={() => !disputeBusy && setDisputeModalTx(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "460px" }}>
            <div className="modal-header">
              <h3 style={{ margin: 0 }}>
                {disputeModalTx.mode === "flag"
                  ? `Mark ${disputeModalTx.tx.reference} as Disputed`
                  : `Resolve Dispute: ${disputeModalTx.tx.reference}`}
              </h3>
              <button className="close-btn" disabled={disputeBusy} onClick={() => setDisputeModalTx(null)}>
                ✕
              </button>
            </div>
            <form onSubmit={handleSubmitDisputeModal}>
              <div className="modal-body">
                {disputeModalTx.mode === "resolve" && (
                  <div style={{ marginBottom: "14px" }}>
                    <label style={{ display: "block", fontSize: "13px", fontWeight: 600, marginBottom: "6px" }}>
                      Resolution Decision
                    </label>
                    <select
                      value={disputeResolution}
                      onChange={(e) => setDisputeResolution(e.target.value)}
                      style={{ width: "100%", padding: "10px 12px", border: "1px solid #d1d5db", borderRadius: "6px" }}
                    >
                      <option value="refunded">Refund / Waive (restore customer credit)</option>
                      <option value="rejected">Reject Dispute (restore transaction)</option>
                    </select>
                  </div>
                )}
                <label style={{ display: "block", fontSize: "13px", fontWeight: 600, marginBottom: "6px" }}>
                  Admin Note
                </label>
                <textarea
                  rows={3}
                  value={disputeNote}
                  onChange={(e) => setDisputeNote(e.target.value)}
                  placeholder={disputeModalTx.mode === "flag" ? "Reason for marking disputed..." : "Optional resolution note..."}
                  style={{ width: "100%", padding: "10px 12px", border: "1px solid #d1d5db", borderRadius: "6px", resize: "vertical" }}
                />
              </div>
              <div className="modal-footer">
                <button type="submit" className={disputeModalTx.mode === "flag" ? "danger" : "primary"} disabled={disputeBusy}>
                  {disputeBusy ? "Saving..." : disputeModalTx.mode === "flag" ? "Mark Disputed" : "Save Resolution"}
                </button>
                <button type="button" className="secondary" disabled={disputeBusy} onClick={() => setDisputeModalTx(null)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* KYC DOCUMENT VIEWER MODAL */}
      {/* ========================================================================= */}
      {selectedUser && (
        <div className="modal-overlay" onClick={() => setSelectedUser(null)}>
          <div className="modal-content doc-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>KYC Document Viewer</h3>
                <p className="muted" style={{ margin: 0 }}>
                  Reviewing {selectedUser.name} ({selectedUser.role.toUpperCase()})
                </p>
              </div>
              <button className="close-btn" onClick={() => setSelectedUser(null)}>
                ✕
              </button>
            </div>

            <div className="modal-body">
              {/* User overview strip */}
              <div className="user-overview-box">
                <div>
                  <strong>Email:</strong> {selectedUser.email}
                </div>
                <div>
                  <strong>Phone:</strong> {selectedUser.phone || "Not provided"}
                </div>
                <div>
                  <strong>Address:</strong> {selectedUser.address || "Not provided"}
                </div>
                <div>
                  <strong>Current KYC Status:</strong>{" "}
                  <span className={`badge badge-${selectedUser.kycStatus || "pending"}`}>
                    {(selectedUser.kycStatus || "pending").toUpperCase()}
                  </span>
                </div>
              </div>

              {/* Document List & Preview */}
              {selectedUser.kycDocuments && selectedUser.kycDocuments.length > 0 ? (
                <div>
                  {/* Document selection tabs */}
                  <div className="doc-tabs">
                    {selectedUser.kycDocuments.map((doc, idx) => (
                      <button
                        key={doc._id || idx}
                        className={`doc-tab-btn ${activeDocIndex === idx ? "active" : ""}`}
                        onClick={() => setActiveDocIndex(idx)}
                      >
                        📄 {doc.type ? doc.type.toUpperCase() : `Document ${idx + 1}`}
                      </button>
                    ))}
                  </div>

                  {/* Active Document Details */}
                  {(() => {
                    const doc = selectedUser.kycDocuments[activeDocIndex] || selectedUser.kycDocuments[0];
                    const fullUrl = getFileUrl(doc);
                    const filename = (doc.filename || doc.originalName || doc.url || "").toLowerCase();
                    const isPdf = /\.pdf$/i.test(filename) || doc.type === "pdf";
                    // If not pdf, treat as image/document preview
                    const isImage = !isPdf;

                    return (
                      <div className="doc-viewer-card">
                        <div className="doc-meta-bar">
                          <div>
                            <p style={{ margin: 0, fontWeight: 600 }}>
                              Type: {doc.type ? doc.type.toUpperCase() : "KYC Document"}
                            </p>
                            <small style={{ color: "var(--muted)" }}>
                              Original Name: {doc.originalName || doc.filename || "document"} •{" "}
                              Uploaded: {doc.uploadedAt ? new Date(doc.uploadedAt).toLocaleString() : "Recently"}
                            </small>
                          </div>
                          <div>
                            <a
                              href={fullUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="primary small"
                              style={{ display: "inline-block", textDecoration: "none" }}
                            >
                              ↗ Open in New Window
                            </a>
                          </div>
                        </div>

                        {/* Inline Preview Container */}
                        <div className="doc-preview-area">
                          {isPdf ? (
                            <div style={{ width: "100%", height: "100%", minHeight: "360px", display: "flex", flexDirection: "column" }}>
                              <iframe
                                src={fullUrl}
                                title="PDF Preview"
                                className="doc-preview-iframe"
                                style={{ width: "100%", height: "400px", border: "1px solid #e2e8f0", borderRadius: "8px" }}
                              />
                              <div style={{ marginTop: "10px", textAlign: "center" }}>
                                <a
                                  href={fullUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="secondary small"
                                  style={{ textDecoration: "none" }}
                                >
                                  📄 Open Full PDF in New Tab
                                </a>
                              </div>
                            </div>
                          ) : (
                            <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                              {!imgError && fullUrl ? (
                                <img
                                  key={`${selectedUser?._id}-${activeDocIndex}-${(fullUrl || "").slice(-15)}`}
                                  src={fullUrl}
                                  alt={doc.originalName || "KYC Document"}
                                  className="doc-preview-img"
                                  style={{
                                    maxHeight: "420px",
                                    maxWidth: "100%",
                                    objectFit: "contain",
                                    borderRadius: "8px",
                                    border: "1px solid #e2e8f0",
                                    boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
                                    background: "#ffffff"
                                  }}
                                  onError={() => setImgError(true)}
                                />
                              ) : (
                                <div className="doc-fallback" style={{ width: "100%", textAlign: "center", padding: "28px 20px", background: "#f8fafc", borderRadius: "10px", border: "1px dashed #cbd5e1" }}>
                                  <div style={{ fontSize: "44px", marginBottom: "10px" }}>📄</div>
                                  <p style={{ color: "#1e293b", fontWeight: 700, fontSize: "16px", margin: "0 0 6px" }}>
                                    {doc.type ? doc.type.toUpperCase() : "KYC DOCUMENT"}
                                  </p>
                                  <p className="muted" style={{ fontSize: "13px", margin: "0 0 6px" }}>
                                    Original File: <strong>{doc.originalName || doc.filename || "Uploaded record"}</strong>
                                  </p>
                                  <p style={{ fontSize: "12px", color: "#64748b", margin: "0 0 16px" }}>
                                    Uploaded: {doc.uploadedAt ? new Date(doc.uploadedAt).toLocaleString() : "Recently"}
                                  </p>
                                  {fullUrl && (
                                    <a
                                      href={fullUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="primary small"
                                      style={{ textDecoration: "none", display: "inline-block" }}
                                    >
                                      ↗ Open / Download Document
                                    </a>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <div className="no-docs-box">
                  <p style={{ fontSize: "16px", fontWeight: 600, color: "#374151", marginBottom: "8px" }}>
                    No KYC documents uploaded by this user yet.
                  </p>
                  <p className="muted" style={{ margin: 0 }}>
                    The user may upload KYC documents (Aadhaar, PAN, Passport, Driving License) from their profile dashboard.
                  </p>
                </div>
              )}
            </div>

            {/* Modal Footer with Quick KYC Action Buttons */}
            <div className="modal-footer" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                <button
                  className="primary btn-approve"
                  onClick={() => updateKyc(selectedUser._id, "approved")}
                  disabled={selectedUser.kycStatus === "approved"}
                >
                  ✓ Approve KYC
                </button>
                <button
                  className="danger btn-reject"
                  onClick={() => updateKyc(selectedUser._id, "rejected")}
                  disabled={selectedUser.kycStatus === "rejected"}
                >
                  ✕ Reject KYC
                </button>
                {selectedUser.role !== "admin" && (
                  <button
                    className="danger btn-delete"
                    onClick={() => setDeleteModalUser(selectedUser)}
                    title="Delete user account"
                  >
                    <Trash2 size={14} style={{ marginRight: "4px" }} /> Delete Account
                  </button>
                )}
              </div>
              <button className="secondary" onClick={() => setSelectedUser(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CREDIT LIMIT MODAL */}
      {/* ========================================================================= */}
      {limitModalUser && (
        <div className="modal-overlay" onClick={() => setLimitModalUser(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "420px" }}>
            <div className="modal-header">
              <h3>Set Customer Credit Limit</h3>
              <button className="close-btn" onClick={() => setLimitModalUser(null)}>
                ✕
              </button>
            </div>
            <form onSubmit={updateCreditLimit}>
              <div className="modal-body">
                <p>
                  Update credit limit for <strong>{limitModalUser.name}</strong> ({limitModalUser.email})
                </p>
                <label style={{ display: "block", fontSize: "13px", fontWeight: 600, margin: "14px 0 6px" }}>
                  Credit Limit (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="500"
                  required
                  value={newCreditLimit}
                  onChange={(e) => setNewCreditLimit(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    border: "1px solid #d1d5db",
                    borderRadius: "6px",
                    fontSize: "15px",
                  }}
                />
              </div>
              <div className="modal-footer">
                <button type="submit" className="primary">
                  Save Credit Limit
                </button>
                <button type="button" className="secondary" onClick={() => setLimitModalUser(null)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* DELETE USER CONFIRMATION MODAL */}
      {/* ========================================================================= */}
      {deleteModalUser && (
        <div className="modal-overlay" onClick={() => !deleting && setDeleteModalUser(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "480px" }}>
            <div className="modal-header" style={{ background: "#fef2f2", borderBottom: "1px solid #fecaca" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <div style={{ background: "#fee2e2", padding: "6px", borderRadius: "8px", display: "flex", color: "#dc2626" }}>
                  <AlertTriangle size={18} />
                </div>
                <h3 style={{ color: "#991b1b", margin: 0 }}>
                  Delete {deleteModalUser.role === "merchant" ? "Merchant" : "Customer"} Account
                </h3>
              </div>
              <button className="close-btn" disabled={deleting} onClick={() => setDeleteModalUser(null)}>
                ✕
              </button>
            </div>

            <div className="modal-body" style={{ padding: "20px" }}>
              <div className="delete-warning-box" style={{ background: "#fff5f5", border: "1px solid #fecaca", borderRadius: "8px", padding: "12px 14px", marginBottom: "16px" }}>
                <p style={{ fontWeight: 700, margin: "0 0 6px", color: "#991b1b", fontSize: "14px", display: "flex", alignItems: "center", gap: "6px" }}>
                  <AlertTriangle size={16} /> Irreversible Permanent Deletion
                </p>
                <p style={{ margin: 0, fontSize: "13px", color: "#7f1d1d", lineHeight: 1.5 }}>
                  Deleting this account will permanently erase the user profile, uploaded KYC documents, transaction records, repayments, settlements, and notifications.
                </p>
              </div>

              <div className="user-overview-box" style={{ margin: 0 }}>
                <div>
                  <strong>Name:</strong> {deleteModalUser.name}
                </div>
                <div>
                  <strong>Email:</strong> {deleteModalUser.email}
                </div>
                <div>
                  <strong>Role:</strong>{" "}
                  <span className={`badge badge-${deleteModalUser.role}`}>
                    {deleteModalUser.role.toUpperCase()}
                  </span>
                </div>
                <div>
                  <strong>KYC Status:</strong>{" "}
                  <span className={`badge badge-${deleteModalUser.kycStatus || "pending"}`}>
                    {(deleteModalUser.kycStatus || "pending").toUpperCase()}
                  </span>
                </div>
                {deleteModalUser.phone && (
                  <div>
                    <strong>Phone:</strong> {deleteModalUser.phone}
                  </div>
                )}
                {deleteModalUser.role === "customer" && (
                  <div>
                    <strong>Credit Limit:</strong> ₹{Number(deleteModalUser.creditLimit || 0).toLocaleString()}
                  </div>
                )}
                <div>
                  <strong>KYC Documents:</strong> {deleteModalUser.kycDocuments?.length || 0} document(s)
                </div>
              </div>
            </div>

            <div className="modal-footer" style={{ background: "#f8fafc", borderTop: "1px solid #e2e8f0" }}>
              <button
                type="button"
                className="danger btn-reject"
                onClick={handleDeleteUser}
                disabled={deleting}
                style={{ display: "flex", alignItems: "center", gap: "6px" }}
              >
                <Trash2 size={15} />
                {deleting ? "Deleting Account..." : `Confirm & Delete ${deleteModalUser.role === "merchant" ? "Merchant" : "Customer"}`}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={deleting}
                onClick={() => setDeleteModalUser(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Card({ title, value, sub }) {
  return (
    <div className="card">
      <span>{title}</span>
      <strong>{value}</strong>
      <small>{sub}</small>
    </div>
  );
}

