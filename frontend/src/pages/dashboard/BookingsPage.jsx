import { useState, useEffect, useCallback, useRef } from 'react';
import { useClient } from '../../context/ClientContext';
import { useAuth } from '../../context/AuthContext';
import Icon from '../../components/Icon';

/* ── helpers ───────────────────────────────────────────────────────────────── */
function useToast() {
  const [toast, setToast] = useState(null);
  const show = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  };
  return [toast, show];
}

function adminFetch(clientId, path, method = 'GET', body) {
  return fetch(`/api/proxy/${clientId}/admin${path}`, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

/* ── date range helpers ────────────────────────────────────────────────────── */
const RANGE_PAGE_SIZE = 200; // the most a client API returns per page
const RANGE_MAX_PAGES = 20;
const DELETE_CONCURRENCY = 4;

/** Local calendar day as YYYY-MM-DD, matching the times shown in the table. */
function dayKey(value) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftDay(key, days) {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + days));
}

function formatDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

/**
 * Load every booking created on the local days from..to (inclusive), or every
 * booking when no dates are given.
 * Client APIs cut days in their own server timezone (UTC when hosted), so ask for
 * one extra day before and keep only the bookings that fall on the chosen days.
 */
async function fetchAllBookings(clientId, from, to, status) {
  const loadPage = async (page) => {
    const params = new URLSearchParams({ page, limit: RANGE_PAGE_SIZE });
    if (from) {
      params.set('from', shiftDay(from, -1));
      params.set('to', to);
    }
    if (status) params.set('status', status);
    const res = await fetch(`/api/proxy/${clientId}/bookings?${params}`, { credentials: 'include' });
    if (!res.ok) throw new Error('Failed to load bookings');
    return res.json();
  };

  const first = await loadPage(1);
  const pages = first.pagination?.pages || 1;
  if (pages > RANGE_MAX_PAGES) {
    throw new Error(from
      ? 'Too many bookings in this period. Please choose fewer days.'
      : 'Too many bookings to filter by payment at once. Please also choose dates.');
  }
  const rows = [...(first.bookings || [])];
  for (let page = 2; page <= pages; page += 4) {
    const batch = [];
    for (let p = page; p < page + 4 && p <= pages; p++) batch.push(loadPage(p));
    (await Promise.all(batch)).forEach((data) => rows.push(...(data.bookings || [])));
  }

  // A booking created while loading can shift rows onto the next page, so de-duplicate
  const unique = [...new Map(rows.map((b) => [b._id, b])).values()];
  if (!from) return unique;
  return unique.filter((b) => {
    const day = dayKey(b.createdAt);
    return day >= from && day <= to;
  });
}

/** Paid if either payment field says so (client apps store both). */
function isPaid(b) {
  return b.payment?.status === 'completed' || b.payment?.status === 'paid' || b.paymentStatus === 'paid';
}

/* ── sub-components ────────────────────────────────────────────────────────── */
function StatusBadge({ status }) {
  const map = {
    parked: ['badge-info', 'Parked', 'car'],
    'recall-requested': ['badge-warning', 'Recalled', 'bell'],
    'in-transit': ['badge-warning', 'In Transit', 'arrowRight'],
    arrived: ['badge-purple', 'Arrived', 'pin'],
    completed: ['badge-success', 'Completed', 'checkCircle'],
    cancelled: ['badge-danger', 'Cancelled', 'xCircle'],
  };
  const [cls, label, icon] = map[status] || ['badge-neutral', status];
  return (
    <span className={`badge ${cls}`}>
      {icon && <Icon name={icon} size={11} />}
      {label}
    </span>
  );
}

function PaymentBadge({ paid, method }) {
  return paid ? (
    <span className="badge badge-success">Paid ({method || 'cash'})</span>
  ) : (
    <span className="badge badge-warning">Unpaid</span>
  );
}

/* ── confirm dialog ────────────────────────────────────────────────────────── */
function ConfirmDialog({ message, onConfirm, onCancel, busy }) {
  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 400 }}
      >
        <div className="modal-header">
          <h2>Confirm Action</h2>
          <button className="modal-close" onClick={onCancel}>✕</button>
        </div>
        <div className="modal-body">
          <p style={{ fontSize: '0.95rem', color: 'var(--text-secondary)' }}>{message}</p>
        </div>
        <div className="modal-footer">
          <button className="btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            className="btn-primary"
            style={{ width: 'auto', padding: '10px 20px', background: 'var(--danger)', border: 'none' }}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Processing...' : 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── main page ─────────────────────────────────────────────────────────────── */
export default function BookingsPage() {
  const { selectedClient } = useClient();
  const { user } = useAuth();
  // Delete is limited to Super Admin. To give Operations Managers access again,
  // swap the two lines below (and re-enable the check in backend/routes/proxy.js).
  const canDeleteBooking = user?.role === 'superadmin';
  // const canDeleteBooking = user?.role === 'superadmin' || user?.role === 'manager';
  const [bookings, setBookings] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, pages: 1 });
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState(''); // '' | 'paid' | 'pending'
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!!selectedClient);
  const [actionBusy, setActionBusy] = useState(null); // bookingId being actioned
  const [confirm, setConfirm] = useState(null); // { booking }
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loadError, setLoadError] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkProgress, setBulkProgress] = useState(null); // { done, total } while deleting
  const latestRequest = useRef(0);

  // Only one date picked means that single day
  const rangeFrom = fromDate || toDate;
  const rangeTo = toDate || fromDate;
  const rangeActive = !!rangeFrom;
  // Client APIs cannot filter by payment, so that also needs every booking loaded
  const loadAll = rangeActive || !!paymentFilter;
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    customerName: '',
    customerPhone: '',
    vehicleNumber: '',
    vehicleType: 'car',
    vehicleModel: '',
    vehicleColor: '',
    parkingSpot: '',
  });
  const [createBusy, setCreateBusy] = useState(false);
  const [toast, showToast] = useToast();

  const handleCreateBooking = async (e) => {
    e.preventDefault();
    if (!selectedClient) {
      showToast('Please select a client site first', 'error');
      return;
    }
    if (!createForm.vehicleNumber.trim() || !createForm.customerPhone.trim()) {
      showToast('Vehicle Number and Customer Phone are required', 'error');
      return;
    }

    setCreateBusy(true);
    try {
      const payload = {
        customer: {
          name: createForm.customerName.trim() || 'Guest Customer',
          phone: createForm.customerPhone.trim(),
        },
        vehicle: {
          number: createForm.vehicleNumber.trim().toUpperCase(),
          type: createForm.vehicleType,
          model: createForm.vehicleModel.trim() || undefined,
          color: createForm.vehicleColor.trim() || undefined,
        },
        location: {
          parkingSpot: createForm.parkingSpot.trim() || undefined,
        },
      };

      const res = await adminFetch(selectedClient, '/bookings', 'POST', payload);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || 'Failed to create booking');
      }

      showToast('Booking created successfully ✓');
      setCreateOpen(false);
      setCreateForm({
        customerName: '',
        customerPhone: '',
        vehicleNumber: '',
        vehicleType: 'car',
        vehicleModel: '',
        vehicleColor: '',
        parkingSpot: '',
      });
      fetchBookings(1);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setCreateBusy(false);
    }
  };

  /* fetch bookings: one page from the server, or everything when dates or payment are filtered */
  const fetchBookings = useCallback(
    async (page = 1) => {
      const requestId = ++latestRequest.current;
      const isStale = () => requestId !== latestRequest.current;
      if (!selectedClient) { setLoading(false); return; }
      setLoading(true);
      setLoadError('');
      try {
        if (loadAll) {
          // Years below 2000 appear briefly while a date is being typed
          if (rangeFrom && (rangeFrom < '2000' || rangeTo < '2000')) throw new Error('Please enter a valid date');
          if (rangeFrom > rangeTo) throw new Error('The "from" date must be on or before the "to" date');
          const rows = await fetchAllBookings(selectedClient, rangeFrom, rangeTo, statusFilter);
          if (isStale()) return;
          setBookings(rows);
          setPagination((p) => ({ ...p, page, total: rows.length }));
          return;
        }

        const loadPage = async (n) => {
          const params = new URLSearchParams({ page: n, limit: pagination.limit });
          if (statusFilter) params.set('status', statusFilter);
          const res = await fetch(`/api/proxy/${selectedClient}/bookings?${params}`, {
            credentials: 'include',
          });
          if (!res.ok) throw new Error('Failed to load bookings');
          return res.json();
        };
        let data = await loadPage(page);
        // Deleting everything on the last page leaves it empty, so step back
        const lastPage = data.pagination?.pages || 1;
        if (page > lastPage) data = await loadPage(lastPage);
        if (isStale()) return;
        setBookings(data.bookings || []);
        setPagination(data.pagination || { page: 1, limit: 25, total: 0, pages: 1 });
      } catch (err) {
        if (isStale()) return;
        setBookings([]);
        setPagination((p) => ({ ...p, page: 1, total: 0, pages: 1 }));
        setLoadError(err.message);
      } finally {
        if (!isStale()) setLoading(false);
      }
    },
    [selectedClient, statusFilter, loadAll, rangeFrom, rangeTo, pagination.limit]
  );

  useEffect(() => {
    if (selectedClient) fetchBookings(1);
  }, [selectedClient, statusFilter, fetchBookings]);

  // Never keep bookings selected that the current filters may be hiding
  useEffect(() => {
    setSelectedIds(new Set());
  }, [selectedClient, statusFilter, paymentFilter, rangeFrom, rangeTo, searchQuery]);

  /* mark paid */
  const handleMarkPaid = async (booking) => {
    setActionBusy(booking._id || booking.bookingId);
    try {
      const method = (!booking.payment?.method || booking.payment?.method === 'pending')
        ? 'cash'
        : booking.payment.method;
      const res = await adminFetch(
        selectedClient,
        `/bookings/${booking._id}/payment`,
        'PATCH',
        { paymentMethod: method, paymentStatus: 'paid' }
      );
      if (!res.ok) {
        const e = await res.json();
        throw new Error(e.message || 'Failed to update payment');
      }
      showToast('Payment marked as paid ✓');
      // It drops out of the "Pending" list, so it must not stay selected unseen
      if (paymentFilter) setSelected([booking], false);
      fetchBookings(pagination.page);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setActionBusy(null);
    }
  };

  /* delete booking */
  const handleDelete = async () => {
    if (!confirm) return;
    const { booking } = confirm;
    setActionBusy(booking._id || booking.bookingId);
    setConfirm(null);
    try {
      const res = await adminFetch(selectedClient, `/bookings/${booking._id}`, 'DELETE');
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.message || 'Failed to delete booking');
      }
      showToast('Booking deleted');
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(booking._id);
        return next;
      });
      fetchBookings(pagination.page);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setActionBusy(null);
    }
  };

  /* delete selected bookings (client APIs only delete one at a time) */
  const handleBulkDelete = async () => {
    if (bulkProgress) return;
    const ids = [...selectedIds];
    const queue = [...ids];
    const deleted = new Set();
    let done = 0;
    let rateLimited = false;
    let firstError = '';
    setBulkProgress({ done: 0, total: ids.length });

    const worker = async () => {
      while (queue.length > 0 && !rateLimited) {
        const id = queue.shift();
        try {
          const res = await adminFetch(selectedClient, `/bookings/${id}`, 'DELETE');
          if (res.ok) {
            deleted.add(id);
          } else if (res.status === 429) {
            rateLimited = true;
          } else {
            const e = await res.json().catch(() => ({}));
            // Already removed by someone else: nothing left to delete
            if (res.status === 404 && e.message === 'Booking not found') deleted.add(id);
            else firstError = firstError || e.message || 'Failed to delete booking';
          }
        } catch (err) {
          firstError = firstError || err.message;
        }
        done += 1;
        setBulkProgress({ done, total: ids.length });
      }
    };
    await Promise.all(Array.from({ length: DELETE_CONCURRENCY }, worker));

    // Whatever was not deleted stays selected so it can be retried
    const remaining = ids.filter((id) => !deleted.has(id));
    setSelectedIds(new Set(remaining));
    setBulkProgress(null);
    setBulkConfirm(false);
    if (remaining.length === 0) {
      showToast(`${deleted.size} booking${deleted.size !== 1 ? 's' : ''} deleted`);
    } else {
      const reason = rateLimited
        ? 'The client site is limiting requests, try the rest again in 15 minutes.'
        : firstError;
      showToast(`Deleted ${deleted.size} of ${ids.length}. ${reason}`, 'error');
    }
    fetchBookings(viewPage);
  };

  /* client-side search */
  const filtered = bookings.filter((b) => {
    if (paymentFilter && isPaid(b) !== (paymentFilter === 'paid')) return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      b.bookingId?.toLowerCase().includes(q) ||
      b.customer?.name?.toLowerCase().includes(q) ||
      b.customer?.phone?.includes(q) ||
      b.vehicle?.number?.toLowerCase().includes(q) ||
      b.driver?.name?.toLowerCase().includes(q)
    );
  });

  /* when every matching booking is loaded, paging happens here */
  const viewPages = loadAll
    ? Math.max(1, Math.ceil(filtered.length / pagination.limit))
    : pagination.pages;
  const viewPage = Math.min(pagination.page, Math.max(1, viewPages));
  const visible = loadAll
    ? filtered.slice((viewPage - 1) * pagination.limit, viewPage * pagination.limit)
    : filtered;
  const totalCount = paymentFilter ? filtered.length : pagination.total;
  const goToPage = (page) => {
    if (loadAll) setPagination((p) => ({ ...p, page }));
    else fetchBookings(page);
  };

  /* selection */
  const allVisibleSelected = visible.length > 0 && visible.every((b) => selectedIds.has(b._id));
  const someVisibleSelected = visible.some((b) => selectedIds.has(b._id));
  const setSelected = (rows, on) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      rows.forEach((b) => (on ? next.add(b._id) : next.delete(b._id)));
      return next;
    });

  const today = dayKey(new Date());
  const presets = [
    ['Today', today, today],
    ['Yesterday', shiftDay(today, -1), shiftDay(today, -1)],
    ['Last 7 days', shiftDay(today, -6), today],
  ];
  const setRange = (from, to) => { setFromDate(from); setToDate(to); };
  const rangeLabel = !rangeActive
    ? ''
    : rangeFrom === rangeTo
      ? formatDay(rangeFrom)
      : `${formatDay(rangeFrom)} to ${formatDay(rangeTo)}`;
  const selectedCount = selectedIds.size;
  const selectedOffPage = selectedCount - visible.filter((b) => selectedIds.has(b._id)).length;

  const isCash = (b) =>
    !b.payment?.method || b.payment?.method === 'cash' || b.payment?.method === 'pending';

  return (
    <div className="page-body">

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 4 }}>Bookings</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.87rem' }}>
            Live booking history — mark payments{canDeleteBooking ? ', delete records,' : ''} and create new bookings
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            id="create-booking-btn"
            className="btn-primary"
            style={{ width: 'auto', padding: '8px 16px', display: 'flex', alignItems: 'center', gap: 6 }}
            onClick={() => setCreateOpen(true)}
            disabled={!selectedClient}
          >
            <Icon name="plus" size={15} /> New Booking
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="data-table-container">
        <div className="data-table-header">
          <h3>
            Bookings List {totalCount > 0 && `(${totalCount})`}
          </h3>
          <div className="data-table-filters">
            <input
              type="text"
              className="filter-input"
              placeholder="Search vehicle, customer, ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 220 }}
            />
            <select
              className="filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="parked">Parked</option>
              <option value="recall-requested">Recalled</option>
              <option value="arrived">Arrived</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select
              className="filter-select"
              aria-label="Payment status"
              value={paymentFilter}
              onChange={(e) => {
                setPaymentFilter(e.target.value);
                setPagination((p) => ({ ...p, page: 1 }));
              }}
            >
              <option value="">All Payments</option>
              <option value="paid">Completed (Paid)</option>
              <option value="pending">Pending (Unpaid)</option>
            </select>
          </div>
          <div className="date-range-picker" style={{ width: '100%' }}>
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
            <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>to</span>
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
            {presets.map(([label, from, to]) => {
              const active = fromDate === from && toDate === to;
              return (
                <button
                  key={label}
                  type="button"
                  className="btn-secondary btn-small"
                  aria-pressed={active}
                  style={active ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
                  onClick={() => setRange(from, to)}
                >
                  {label}
                </button>
              );
            })}
            {rangeActive && (
              <button type="button" className="btn-secondary btn-small" onClick={() => setRange('', '')}>
                Clear dates
              </button>
            )}
          </div>
        </div>

        {canDeleteBooking && selectedCount > 0 && (
          <div
            style={{
              display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
              padding: '10px 20px', borderBottom: '1px solid var(--border)',
            }}
          >
            <strong style={{ fontSize: '0.85rem' }}>
              {selectedCount} selected
              {selectedOffPage > 0 && ` (${selectedOffPage} on other pages)`}
            </strong>
            {loadAll && filtered.length > visible.length && selectedCount < filtered.length && (
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={() => setSelected(filtered, true)}
                disabled={loading}
              >
                Select all {filtered.length} matching
              </button>
            )}
            <button type="button" className="btn-secondary btn-small" onClick={() => setSelectedIds(new Set())}>
              Clear selection
            </button>
            <button
              id="delete-selected-bookings-btn"
              type="button"
              className="btn-secondary btn-small btn-danger"
              onClick={() => setBulkConfirm(true)}
              disabled={loading}
            >
              <Icon name="trash" size={14} /> Delete selected
            </button>
          </div>
        )}

        {loading ? (
          <div className="page-loading"><div className="spinner" /><span>Fetching bookings...</span></div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon"><Icon name="clipboard" size={48} /></div>
            <h3>{loadError ? 'Could not show bookings' : 'No bookings found'}</h3>
            <p>{loadError || 'Try clearing filters or selecting another client'}</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  {canDeleteBooking && (
                    <th style={{ width: 36 }}>
                      <input
                        type="checkbox"
                        aria-label="Select all bookings on this page"
                        checked={allVisibleSelected}
                        ref={(el) => { if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected; }}
                        onChange={(e) => setSelected(visible, e.target.checked)}
                        style={{ width: 16, height: 16, accentColor: 'var(--accent)', cursor: 'pointer' }}
                      />
                    </th>
                  )}
                  <th>Booking ID</th>
                  <th>Customer</th>
                  <th>Vehicle</th>
                  <th>Driver</th>
                  <th>Status</th>
                  <th>Payment</th>
                  <th>Time</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((b) => {
                  const bid = b._id || b.bookingId;
                  const busy = actionBusy === bid || actionBusy === b._id;
                  const paid = isPaid(b);
                  const cash = isCash(b);

                  return (
                    <tr key={bid}>
                      {canDeleteBooking && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select booking ${b.bookingId}`}
                            checked={selectedIds.has(b._id)}
                            onChange={(e) => setSelected([b], e.target.checked)}
                            style={{ width: 16, height: 16, accentColor: 'var(--accent)', cursor: 'pointer' }}
                          />
                        </td>
                      )}
                      <td>
                        <strong>{b.bookingId}</strong>
                        {b.location?.parkingSpot && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            Spot: {b.location.parkingSpot}
                          </div>
                        )}
                      </td>
                      <td>
                        <strong>{b.customer?.name}</strong>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {b.customer?.phone}
                        </div>
                      </td>
                      <td>
                        <strong style={{ letterSpacing: 0.5, color: 'var(--accent)' }}>
                          {b.vehicle?.number}
                        </strong>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {[b.vehicle?.color, b.vehicle?.model, b.vehicle?.type]
                            .filter(Boolean)
                            .join(' • ')}
                        </div>
                      </td>
                      <td>{b.driver?.name || <span style={{ color: 'var(--text-muted)' }}>Unassigned</span>}</td>
                      <td><StatusBadge status={b.status} /></td>
                      <td>
                        <PaymentBadge
                          paid={paid}
                          method={b.payment?.method}
                        />
                        {b.payment?.amount ? (
                          <span style={{ marginLeft: 6, fontWeight: 700, fontSize: '0.8rem' }}>
                            ₹{b.payment.amount}
                          </span>
                        ) : null}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                        {new Date(b.createdAt).toLocaleString('en-IN', {
                          day: '2-digit', month: 'short',
                          hour: '2-digit', minute: '2-digit', hour12: true,
                        })}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          {/* Mark Paid — only for unpaid cash bookings */}
                          {!paid && cash && (
                            <button
                              className="btn-secondary btn-small"
                              style={{ color: 'var(--success)', borderColor: 'rgba(16,185,129,0.3)', whiteSpace: 'nowrap' }}
                              onClick={() => handleMarkPaid(b)}
                              disabled={busy}
                              title="Mark as paid (cash)"
                            >
                              {busy ? '...' : <><Icon name="card" size={13} /> Mark Paid</>}
                            </button>
                          )}
                          {/* Delete — see canDeleteBooking */}
                          {canDeleteBooking && (
                            <button
                              className="btn-secondary btn-small btn-danger"
                              onClick={() => setConfirm({ booking: b })}
                              disabled={busy}
                              title="Delete booking"
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!loading && viewPages > 1 && (
          <div className="data-table-footer">
            <span>Page {viewPage} of {viewPages}</span>
            <div className="pagination">
              <button
                disabled={viewPage <= 1}
                onClick={() => goToPage(viewPage - 1)}
              >
                Previous
              </button>
              <button
                disabled={viewPage >= viewPages}
                onClick={() => goToPage(viewPage + 1)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create Booking Modal */}
      {createOpen && (
        <div className="modal-overlay" onClick={() => setCreateOpen(false)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 480 }}
          >
            <div className="modal-header">
              <h2>Create Valet Booking</h2>
              <button className="modal-close" onClick={() => setCreateOpen(false)}>✕</button>
            </div>

            <form onSubmit={handleCreateBooking}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label>Customer Name</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. John Doe"
                      value={createForm.customerName}
                      onChange={(e) => setCreateForm({ ...createForm, customerName: e.target.value })}
                    />
                  </div>

                  <div className="form-group" style={{ margin: 0 }}>
                    <label>Customer Phone *</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. 9876543210"
                      value={createForm.customerPhone}
                      onChange={(e) => setCreateForm({ ...createForm, customerPhone: e.target.value })}
                      required
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 12 }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label>Vehicle Number *</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. MH02AB1234"
                      value={createForm.vehicleNumber}
                      onChange={(e) => setCreateForm({ ...createForm, vehicleNumber: e.target.value })}
                      required
                      style={{ textTransform: 'uppercase', letterSpacing: 1 }}
                    />
                  </div>

                  <div className="form-group" style={{ margin: 0 }}>
                    <label>Vehicle Type</label>
                    <select
                      className="form-input"
                      value={createForm.vehicleType}
                      onChange={(e) => setCreateForm({ ...createForm, vehicleType: e.target.value })}
                    >
                      <option value="car">Car</option>
                      <option value="suv">SUV</option>
                      <option value="bike">Bike</option>
                      <option value="luxury">Luxury</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label>Vehicle Model</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. Honda City"
                      value={createForm.vehicleModel}
                      onChange={(e) => setCreateForm({ ...createForm, vehicleModel: e.target.value })}
                    />
                  </div>

                  <div className="form-group" style={{ margin: 0 }}>
                    <label>Vehicle Color</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. White"
                      value={createForm.vehicleColor}
                      onChange={(e) => setCreateForm({ ...createForm, vehicleColor: e.target.value })}
                    />
                  </div>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label>Parking Spot / Notes</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. Spot A-04 or VIP"
                    value={createForm.parkingSpot}
                    onChange={(e) => setCreateForm({ ...createForm, parkingSpot: e.target.value })}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setCreateOpen(false)}
                  disabled={createBusy}
                >
                  Cancel
                </button>
                <button
                  id="submit-create-booking-btn"
                  type="submit"
                  className="btn-primary"
                  style={{ width: 'auto', padding: '10px 24px' }}
                  disabled={createBusy}
                >
                  {createBusy ? 'Creating...' : 'Create Booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Dialog */}
      {confirm && (
        <ConfirmDialog
          message={`Delete booking ${confirm.booking.bookingId}? This cannot be undone.`}
          onConfirm={handleDelete}
          onCancel={() => setConfirm(null)}
          busy={!!actionBusy}
        />
      )}

      {bulkConfirm && (
        <ConfirmDialog
          message={bulkProgress
            ? `Deleting bookings: ${bulkProgress.done} of ${bulkProgress.total} done. Please keep this page open.`
            : `Delete ${selectedCount} selected booking${selectedCount !== 1 ? 's' : ''}${rangeActive ? ` from ${rangeLabel}` : ''}? This cannot be undone.`}
          onConfirm={handleBulkDelete}
          onCancel={() => { if (!bulkProgress) setBulkConfirm(false); }}
          busy={!!bulkProgress}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="toast-container">
          <div className={`toast toast-${toast.type}`}>{toast.msg}</div>
        </div>
      )}
    </div>
  );
}
