import ProfileCompletion from './ProfileCompletion';
import DocumentsPanel from './DocumentsPanel';
import { sectionsFor } from './DriverProfileView';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const STATUS = { pending: 'Pending', hr_approved: 'Sent for Verification', verified: 'Verified', approved: 'Approved', rejected: 'Rejected' };

// Fields the driver's own profile page does not show
function staffSections(kind, r) {
  const source = r.submittedViaPublicForm ? 'Public registration form' : 'Added by staff';
  if (kind === 'fulltime') {
    return [
      ['Employment', [
        ['Department', r.department], ['Joining Date', fmtDate(r.joiningDate)],
        ['Monthly Salary', r.salary ? `₹${r.salary.toLocaleString('en-IN')}` : ''],
      ]],
      ['Registration', [
        ['Status', STATUS[r.status] || r.status], ['Registered On', fmtDate(r.createdAt)], ['Registered Through', source],
        ['Declaration', r.declarationAccepted ? `Accepted${r.declarationDate ? ` on ${fmtDate(r.declarationDate)}` : ''}` : 'Not accepted'],
        ['Verified By', r.verifiedBy], ['Verified On', fmtDate(r.verifiedAt)], ['Rejection Remarks', r.rejectionRemarks],
      ]],
    ];
  }
  return [['Registration', [
    ['Status', STATUS[r.status] || r.status], ['Registered Through', source], ['Rejection Remarks', r.rejectionRemarks],
  ]]];
}

// Every registration field and document of one driver, for staff.
// kind: 'fulltime' | 'parttime'
export default function DriverDetailsModal({ kind, rec, onClose, onEdit, onReview, busyKey, error }) {
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-content" style={{ maxWidth: 720 }}>
        <div className="modal-header">
          <h2>{rec.firstName} {rec.lastName} — {kind === 'fulltime' ? 'Full-Time' : 'Part-Time'} Driver</h2>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          {rec.photoUrl && (
            <div style={{ textAlign: 'center', marginBottom: 12 }}>
              <img src={rec.photoUrl} alt="Driver" style={{ width: 100, height: 100, borderRadius: '50%', objectFit: 'cover', border: '3px solid var(--accent)' }} />
            </div>
          )}
          <ProfileCompletion completion={rec.profileCompletion} showMissing />

          {[...sectionsFor(kind, rec), ...staffSections(kind, rec)].map(([heading, rows]) => (
            <div key={heading} style={{ marginTop: 18 }}>
              <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--accent)', marginBottom: 8 }}>{heading}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                {rows.map(([label, val]) => (
                  <div key={label} style={{ background: 'var(--bg-input)', padding: '10px 12px', borderRadius: 'var(--radius-sm)' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase', marginBottom: 3 }}>{label}</div>
                    <div style={{ fontSize: '0.87rem', fontWeight: 500, overflowWrap: 'anywhere' }}>{val || '—'}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div style={{ marginTop: 18 }}>
            <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--accent)' }}>Documents</div>
            {error && <div className="login-error" style={{ marginTop: 8 }}>{error}</div>}
            <DocumentsPanel documents={rec.documents} mode="review" onReview={onReview} busyKey={busyKey} />
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Close</button>
          <button className="btn-primary" style={{ width: 'auto', padding: '9px 20px' }} onClick={onEdit}>Edit Details</button>
        </div>
      </div>
    </div>
  );
}
