import { useEffect, useState, FormEvent } from "react";

interface UserProfile {
  id: string;
  name: string;
  email: string;
}

interface EventItem {
  id: string;
  title: string;
  venue: string;
  eventDate: string;
  totalSeats: number;
  availableSeats: number;
}

interface BookingItem {
  id: string;
  userId: string | null;
  eventId: string;
  customerEmail: string;
  seats: number;
  status: "PENDING" | "CONFIRMED" | "CANCELLED";
  reason: string | null;
  createdAt: string;
}

interface NotificationItem {
  id: string;
  bookingId: string | null;
  customerEmail: string;
  type: "CONFIRMED" | "CANCELLED" | "WELCOME";
  message: string;
  createdAt: string;
}

type Tab = "browse" | "tickets" | "activity";
type StatusFilter = "ALL" | "CONFIRMED" | "CANCELLED" | "PENDING";

const TOKEN_KEY = "stagepass_jwt";

const COVER_IMAGES = [
  "https://images.unsplash.com/photo-1540575467063-178a50c2df87?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1501281668745-f7f57925c3b4?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1505373877841-8d25f7d46678?auto=format&fit=crop&w=800&q=80",
];

function coverForEvent(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return COVER_IMAGES[hash % COVER_IMAGES.length];
}

function formatEventDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function App() {
  const [tab, setTab] = useState<Tab>("browse");
  const [search, setSearch] = useState("");
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<UserProfile | null>(null);

  const [events, setEvents] = useState<EventItem[]>([]);
  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  // Auth Modal
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("armand@sapi.click");
  const [authPassword, setAuthPassword] = useState("password123");
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Checkout Modal
  const [checkoutEvent, setCheckoutEvent] = useState<EventItem | null>(null);
  const [seats, setSeats] = useState(1);
  const [submitting, setSubmitting] = useState(false);

  // Create Event Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [title, setTitle] = useState("");
  const [venue, setVenue] = useState("");
  const [totalSeats, setTotalSeats] = useState(40);
  const [eventDate, setEventDate] = useState(() =>
    new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 16)
  );

  function authHeaders(): HeadersInit {
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  function saveSession(newToken: string, profile: UserProfile) {
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(profile);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setBookings([]);
    setNotifications([]);
    setTab("browse");
    setToast({ text: "Signed out." });
  }

  // Verify saved token on startup / token change
  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    fetch("/api/v1/users/me", { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : null))
      .then((profile) => {
        if (profile) {
          setUser(profile);
        } else {
          localStorage.removeItem(TOKEN_KEY);
          setToken(null);
          setUser(null);
        }
      })
      .catch(() => {});
  }, [token]);

  async function refreshAll(currentToken = token) {
    try {
      const evRes = await fetch("/api/v1/events");
      if (evRes.ok) {
        setEvents(await evRes.json());
      }

      if (currentToken) {
        const headers = { Authorization: `Bearer ${currentToken}` };
        const [bkRes, ntRes] = await Promise.all([
          fetch("/api/v1/bookings", { headers }),
          fetch("/api/v1/notifications", { headers }),
        ]);
        if (bkRes.ok) setBookings(await bkRes.json());
        if (ntRes.ok) setNotifications(await ntRes.json());
      }
    } catch {
      setToast({ text: "Could not reach backend services.", isError: true });
    }
  }

  useEffect(() => {
    refreshAll(token);
    const timer = setInterval(() => refreshAll(token), 2500);
    return () => clearInterval(timer);
  }, [token]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthSubmitting(true);
    try {
      const endpoint =
        authMode === "login" ? "/api/v1/users/login" : "/api/v1/users/register";
      const payload =
        authMode === "login"
          ? { email: authEmail, password: authPassword }
          : { name: authName, email: authEmail, password: authPassword };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ text: data.error ?? "Authentication failed.", isError: true });
        return;
      }

      saveSession(data.token, data.user);
      setShowAuthModal(false);
      setToast({
        text:
          authMode === "login"
            ? `Welcome back, ${data.user.name}!`
            : `Account created! Welcome, ${data.user.name}!`,
      });
      await refreshAll(data.token);
    } finally {
      setAuthSubmitting(false);
    }
  }

  function openCheckout(ev: EventItem) {
    if (!user) {
      setAuthMode("login");
      setShowAuthModal(true);
      setToast({ text: "Please sign in or register to reserve tickets." });
      return;
    }
    setCheckoutEvent(ev);
    setSeats(1);
  }

  function openCreateEvent() {
    if (!user) {
      setAuthMode("login");
      setShowAuthModal(true);
      setToast({ text: "Please sign in to create an event." });
      return;
    }
    setShowCreateModal(true);
  }

  async function handlePlaceOrder(e: FormEvent) {
    e.preventDefault();
    if (!checkoutEvent) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          eventId: checkoutEvent.id,
          seats: Number(seats),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setToast({ text: data.error ?? "Order failed.", isError: true });
        return;
      }
      setToast({
        text: `Order placed for "${checkoutEvent.title}" (${seats} ticket${seats > 1 ? "s" : ""}). Processing via RabbitMQ Saga...`,
      });
      setCheckoutEvent(null);
      setTab("tickets");
      await refreshAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateEvent(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/events", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({
        title,
        venue,
        eventDate: new Date(eventDate).toISOString(),
        totalSeats: Number(totalSeats),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setToast({ text: data.error ?? "Failed to create event.", isError: true });
      return;
    }
    const created = (await res.json()) as EventItem;
    setTitle("");
    setVenue("");
    setTotalSeats(40);
    setShowCreateModal(false);
    setTab("browse");
    setToast({ text: `Event "${created.title}" published.` });
    await refreshAll();
  }

  const eventNameById = new Map(events.map((ev) => [ev.id, ev.title]));
  const query = search.trim().toLowerCase();
  const visibleEvents = query
    ? events.filter(
        (ev) =>
          ev.title.toLowerCase().includes(query) ||
          ev.venue.toLowerCase().includes(query)
      )
    : events;

  const filteredBookings =
    statusFilter === "ALL"
      ? bookings
      : bookings.filter((b) => b.status === statusFilter);

  return (
    <>
      {/* Top Navbar */}
      <header className="navbar">
        <div className="logo" onClick={() => setTab("browse")}>
          stagepass
        </div>

        <div className="search-wrap">
          <span className="search-icon">🔍</span>
          <input
            className="search-input"
            placeholder="Search events or venues"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              if (tab !== "browse") setTab("browse");
            }}
          />
        </div>

        <nav className="nav-links">
          <button
            className={`nav-btn ${tab === "browse" ? "active" : ""}`}
            onClick={() => setTab("browse")}
          >
            Browse Events
          </button>
          <button
            className={`nav-btn ${tab === "tickets" ? "active" : ""}`}
            onClick={() => setTab("tickets")}
          >
            My Tickets
            {user && <span className="nav-pill">{bookings.length}</span>}
          </button>
          <button
            className={`nav-btn ${tab === "activity" ? "active" : ""}`}
            onClick={() => setTab("activity")}
          >
            Notifications
            {user && <span className="nav-pill">{notifications.length}</span>}
          </button>
          <button className="btn-create" onClick={openCreateEvent}>
            + Create Event
          </button>

          {user ? (
            <>
              <span className="user-chip">{user.name}</span>
              <button className="btn-outline" onClick={handleLogout}>
                Log out
              </button>
            </>
          ) : (
            <button
              className="btn-outline"
              onClick={() => {
                setAuthMode("login");
                setShowAuthModal(true);
              }}
            >
              Sign In
            </button>
          )}
        </nav>
      </header>

      <main className="page-wrap">
        {toast && (
          <div className={`toast-bar ${toast.isError ? "error" : ""}`}>
            <span>{toast.text}</span>
            <button className="toast-close" onClick={() => setToast(null)}>
              ×
            </button>
          </div>
        )}

        {/* TAB 1: BROWSE EVENTS */}
        {tab === "browse" && (
          <>
            <div className="section-head">
              <div>
                <h1>Upcoming events</h1>
                <p>Click any event to reserve tickets.</p>
              </div>
            </div>

            {visibleEvents.length === 0 ? (
              <div className="empty-state">No events match your search.</div>
            ) : (
              <div className="events-grid">
                {visibleEvents.map((ev) => {
                  const soldOut = ev.availableSeats === 0;
                  const low = !soldOut && ev.availableSeats <= 5;
                  return (
                    <article
                      key={ev.id}
                      className="event-card"
                      onClick={() => openCheckout(ev)}
                    >
                      <div
                        className="event-cover"
                        style={{ backgroundImage: `url(${coverForEvent(ev.id)})` }}
                      >
                        {soldOut ? (
                          <span className="cover-badge soldout">Sold out</span>
                        ) : low ? (
                          <span className="cover-badge low">
                            Only {ev.availableSeats} left
                          </span>
                        ) : (
                          <span className="cover-badge">
                            {ev.availableSeats} seats left
                          </span>
                        )}
                      </div>

                      <div className="event-body">
                        <div className="event-date">{formatEventDate(ev.eventDate)}</div>
                        <h3 className="event-name">{ev.title}</h3>
                        <div className="event-location">{ev.venue}</div>

                        <div className="event-footer">
                          <span className="event-cap">Capacity: {ev.totalSeats}</span>
                          <button
                            type="button"
                            className="btn-ticket"
                            onClick={(e) => {
                              e.stopPropagation();
                              openCheckout(ev);
                            }}
                          >
                            Get Tickets
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* TAB 2: MY TICKETS */}
        {tab === "tickets" && (
          <>
            <div className="section-head">
              <div>
                <h1>My Tickets</h1>
                <p>
                  {user
                    ? `Showing reservations for ${user.email}.`
                    : "Sign in to view your reservations."}
                </p>
              </div>
            </div>

            {!user ? (
              <div className="empty-state">
                <p>Please sign in to see your tickets.</p>
                <button
                  className="btn-create"
                  onClick={() => {
                    setAuthMode("login");
                    setShowAuthModal(true);
                  }}
                >
                  Sign In / Register
                </button>
              </div>
            ) : (
              <>
                <div className="filter-bar">
                  {(["ALL", "CONFIRMED", "CANCELLED", "PENDING"] as StatusFilter[]).map(
                    (f) => (
                      <button
                        key={f}
                        className={`filter-tab ${statusFilter === f ? "active" : ""}`}
                        onClick={() => setStatusFilter(f)}
                      >
                        {f}
                      </button>
                    )
                  )}
                </div>

                {filteredBookings.length === 0 ? (
                  <div className="empty-state">No tickets in this category yet.</div>
                ) : (
                  <div className="tickets-list">
                    {filteredBookings.map((bk) => (
                      <div className="ticket-row" key={bk.id}>
                        <div>
                          <div className="ticket-row-title">
                            {eventNameById.get(bk.eventId) ?? bk.eventId.slice(0, 8)}
                          </div>
                          <div className="ticket-row-meta">
                            {bk.customerEmail} · {bk.seats} ticket
                            {bk.seats > 1 ? "s" : ""} ·{" "}
                            {new Date(bk.createdAt).toLocaleTimeString()}
                          </div>
                          {bk.reason && (
                            <div className="ticket-row-reason">{bk.reason}</div>
                          )}
                        </div>
                        <span className={`status-tag ${bk.status}`}>{bk.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* TAB 3: NOTIFICATIONS */}
        {tab === "activity" && (
          <>
            <div className="section-head">
              <div>
                <h1>Notifications</h1>
                <p>
                  {user
                    ? `Messages delivered to ${user.email} via RabbitMQ Publish–Subscribe.`
                    : "Sign in to view your notifications."}
                </p>
              </div>
            </div>

            {!user ? (
              <div className="empty-state">
                <p>Please sign in to see your notifications.</p>
                <button
                  className="btn-create"
                  onClick={() => {
                    setAuthMode("login");
                    setShowAuthModal(true);
                  }}
                >
                  Sign In / Register
                </button>
              </div>
            ) : notifications.length === 0 ? (
              <div className="empty-state">No notifications yet.</div>
            ) : (
              <div className="tickets-list">
                {notifications.map((n) => (
                  <div className="ticket-row" key={n.id}>
                    <div>
                      <div className="ticket-row-title">{n.message}</div>
                      <div className="ticket-row-meta">
                        To: {n.customerEmail} ·{" "}
                        {new Date(n.createdAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <span className={`status-tag ${n.type}`}>{n.type}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* Footer with Swagger API Docs */}
      <footer className="footer">
        <div className="footer-inner">
          <span>StagePass · 4-Microservice Kubernetes Platform</span>
          <div className="footer-links">
            <a href="/api/v1/users/docs" target="_blank" rel="noreferrer">
              Users OpenAPI
            </a>
            <a href="/api/v1/events/docs" target="_blank" rel="noreferrer">
              Events OpenAPI
            </a>
            <a href="/api/v1/bookings/docs" target="_blank" rel="noreferrer">
              Bookings OpenAPI
            </a>
            <a href="/api/v1/notifications/docs" target="_blank" rel="noreferrer">
              Notifications OpenAPI
            </a>
          </div>
        </div>
      </footer>

      {/* AUTH MODAL (SIGN IN / REGISTER) */}
      {showAuthModal && (
        <div className="modal-backdrop" onClick={() => setShowAuthModal(false)}>
          <div
            className="modal"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>{authMode === "login" ? "Sign in to StagePass" : "Create account"}</h2>
              <button
                className="modal-close"
                onClick={() => setShowAuthModal(false)}
              >
                ×
              </button>
            </div>

            <div className="auth-tabs">
              <button
                type="button"
                className={`auth-tab ${authMode === "login" ? "active" : ""}`}
                onClick={() => setAuthMode("login")}
              >
                Sign In
              </button>
              <button
                type="button"
                className={`auth-tab ${authMode === "register" ? "active" : ""}`}
                onClick={() => setAuthMode("register")}
              >
                Register
              </button>
            </div>

            <form style={{ padding: 24 }} onSubmit={handleAuthSubmit}>
              {authMode === "register" && (
                <div className="field">
                  <label>Full name</label>
                  <input
                    placeholder="e.g. Anna Kovács"
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    required
                  />
                </div>
              )}
              <div className="field">
                <label>Email</label>
                <input
                  type="email"
                  placeholder="you@example.com"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Password</label>
                <input
                  type="password"
                  minLength={6}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  required
                />
              </div>

              {authMode === "login" && (
                <div style={{ marginBottom: 8 }}>
                  <button
                    type="button"
                    className="link-subtle"
                    onClick={() => {
                      setAuthEmail("armand@sapi.click");
                      setAuthPassword("password123");
                    }}
                  >
                    Use demo account (armand@sapi.click / password123)
                  </button>
                </div>
              )}

              <button className="btn-order" type="submit" disabled={authSubmitting}>
                {authSubmitting
                  ? "Verifying (Argon2id)..."
                  : authMode === "login"
                  ? "Sign In"
                  : "Create Account"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* CHECKOUT MODAL */}
      {checkoutEvent && user && (
        <div className="modal-backdrop" onClick={() => setCheckoutEvent(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{checkoutEvent.title}</h2>
              <button
                className="modal-close"
                onClick={() => setCheckoutEvent(null)}
              >
                ×
              </button>
            </div>

            <form className="checkout-body" onSubmit={handlePlaceOrder}>
              <div className="checkout-left">
                <div className="event-date">
                  {formatEventDate(checkoutEvent.eventDate)}
                </div>
                <div className="event-location" style={{ marginBottom: 20 }}>
                  {checkoutEvent.venue}
                </div>

                <div className="qty-row">
                  <div>
                    <div style={{ fontWeight: 700 }}>General Admission</div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      {checkoutEvent.availableSeats} seats remaining
                    </div>
                  </div>
                  <div className="qty-controls">
                    <button
                      type="button"
                      className="qty-btn"
                      onClick={() => setSeats((s) => Math.max(1, s - 1))}
                    >
                      −
                    </button>
                    <span className="qty-val">{seats}</span>
                    <button
                      type="button"
                      className="qty-btn"
                      onClick={() => setSeats((s) => s + 1)}
                    >
                      +
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 6,
                    background: "var(--bg-subtle)",
                    fontSize: 13,
                    marginBottom: 14,
                  }}
                >
                  Booking as <strong>{user.name}</strong> ({user.email})
                </div>

                <button
                  type="button"
                  className="link-subtle"
                  onClick={() => setSeats(checkoutEvent.availableSeats + 5)}
                >
                  Test overbooking ({checkoutEvent.availableSeats + 5} seats — triggers Saga cancellation)
                </button>
              </div>

              <div className="checkout-right">
                <div>
                  <h3 style={{ margin: "0 0 14px", fontSize: 15 }}>Order summary</h3>
                  <div className="summary-line">
                    <span>{seats} × General Admission</span>
                    <span>Free</span>
                  </div>
                  <div className="summary-line">
                    <span>Processing</span>
                    <span>Async Saga</span>
                  </div>
                  <div className="summary-total">
                    <span>Total</span>
                    <span>
                      {seats} ticket{seats > 1 ? "s" : ""}
                    </span>
                  </div>
                </div>

                <button className="btn-order" type="submit" disabled={submitting}>
                  {submitting ? "Placing order..." : "Place Order"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE EVENT MODAL */}
      {showCreateModal && (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <div
            className="modal"
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>Create Event</h2>
              <button
                className="modal-close"
                onClick={() => setShowCreateModal(false)}
              >
                ×
              </button>
            </div>

            <form style={{ padding: 24 }} onSubmit={handleCreateEvent}>
              <div className="field">
                <label>Event title</label>
                <input
                  placeholder="e.g. Summer Jazz Festival"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Venue</label>
                <input
                  placeholder="e.g. Kultúrpalota"
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Date and time</label>
                <input
                  type="datetime-local"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Total seats</label>
                <input
                  type="number"
                  min={1}
                  value={totalSeats}
                  onChange={(e) => setTotalSeats(Number(e.target.value))}
                  required
                />
              </div>
              <button className="btn-order" type="submit">
                Publish Event
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
