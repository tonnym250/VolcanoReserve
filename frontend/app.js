(function () {
  "use strict";

  const liveNotice = "Live records are loaded from the application database.";
  const money = new Intl.NumberFormat("en-RW", { style: "currency", currency: "RWF", maximumFractionDigits: 0 });
  const dateOptions = { day: "numeric", month: "short", year: "numeric" };
  const state = {
    rooms: [],
    reservations: [],
    activities: [],
    bookings: []
  };

  async function api(path, options) {
    const request = Object.assign({ method: "GET", headers: {} }, options || {});
    request.headers.Accept = "application/json";
    if (request.body !== undefined) {
      request.headers["Content-Type"] = "application/json";
      request.body = JSON.stringify(request.body);
    }
    let response;
    try {
      response = await fetch("/api" + path, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        credentials: "same-origin"
      });
    } catch (error) {
      throw new Error("Cannot reach the API. Open the application through Nginx and confirm the backend is running.");
    }
    const text = await response.text();
    let result = {};
    if (text) {
      try {
        result = JSON.parse(text);
      } catch (error) {
        throw new Error("The application returned an invalid response.");
      }
    }
    if (response.status === 401 && !window.location.pathname.endsWith("/login.html")) {
      window.location.href = "login.html";
      throw new Error("Your staff session has expired. Sign in again.");
    }
    if (!response.ok) {
      throw new Error(result.error && result.error.message ? result.error.message : "The request failed with status " + response.status + ".");
    }
    return result;
  }

  function showLoadError(error) {
    const message = error && error.message ? error.message : "Could not load live records.";
    document.querySelectorAll("[data-notice-text]").forEach(function (item) { item.textContent = message; });
    const connection = document.querySelector("[data-connection]");
    if (connection) connection.textContent = "Service unavailable";
  }

  function setConnected() {
    document.querySelectorAll("[data-notice-text]").forEach(function (item) { item.textContent = liveNotice; });
    const connection = document.querySelector("[data-connection]");
    if (connection) connection.textContent = "Connected";
  }

  function formatDate(value, options) {
    if (!value) return "—";
    const date = new Date(value.length === 10 ? value + "T12:00:00" : value);
    return new Intl.DateTimeFormat("en-GB", options || dateOptions).format(date);
  }
  function attr(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function statusClass(status) {
    const value = String(status).toLowerCase();
    if (value.includes("available") || value.includes("confirmed") || value.includes("active") || value.includes("checked out")) return "status-available";
    if (value.includes("reserved") || value.includes("upcoming") || value.includes("pending")) return "status-reserved";
    if (value.includes("full") || value.includes("maintenance") || value.includes("cancel")) return "status-maintenance";
    return "status-reserved";
  }
  function badge(status) {
    return '<span class="status ' + statusClass(status) + '">' + attr(status) + "</span>";
  }
  function toast(message) {
    const region = document.querySelector(".toast-region");
    if (!region) return;
    const item = document.createElement("div");
    item.className = "toast";
    item.setAttribute("role", "status");
    item.textContent = message;
    region.appendChild(item);
    window.setTimeout(function () { item.remove(); }, 5200);
  }
  function setDynamicDate() {
    const dateTarget = document.querySelector("[data-today]");
    if (dateTarget) dateTarget.textContent = formatDate(new Date().toISOString().slice(0, 10), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }
  function wireDashboard() {
    const arrivalsBody = document.getElementById("arrivalsBody");
    if (!arrivalsBody) return;
    api("/dashboard").then(function (data) {
      const metrics = data.metrics;
      document.querySelectorAll("[data-metric]").forEach(function (item) {
        const key = item.getAttribute("data-metric");
        if (Object.prototype.hasOwnProperty.call(metrics, key)) item.textContent = metrics[key];
      });
      arrivalsBody.innerHTML = data.arrivals.length ? data.arrivals.map(function (item) {
        return "<tr><td><span class=\"primary-cell\">" + attr(item.guest) + "</span><span class=\"secondary-cell\">" + attr(item.source) + " · #" + attr(item.id) + "</span></td>" +
          "<td>" + attr(item.roomNumber) + '<span class="secondary-cell">' + attr(item.room.split(" · ").slice(1).join(" · ")) + "</span></td>" +
          "<td>" + formatDate(item.checkIn) + '<span class="secondary-cell">to ' + formatDate(item.checkOut) + "</span></td><td>" + badge(item.status) + "</td></tr>";
      }).join("") : '<tr><td colspan="4"><div class="empty-state"><strong>No upcoming arrivals</strong>Reservations will appear here when they are recorded.</div></td></tr>';
      const capacityList = document.getElementById("capacityList");
      if (capacityList) {
        capacityList.innerHTML = data.capacity.length ? data.capacity.map(function (item) {
          const fill = Math.min(100, Math.round(item.booked / item.capacity * 100));
          return '<div class="capacity-item"><div class="capacity-meta"><span class="capacity-name">' + attr(item.name) +
            '</span><span class="capacity-count">' + item.booked + " / " + item.capacity +
            '</span></div><div class="capacity-track"><div class="capacity-fill' + (fill >= 90 ? " rust" : fill >= 70 ? " warm" : "") +
            '" style="width:' + fill + '%"></div></div></div>';
        }).join("") : '<div class="empty-state"><strong>No activities scheduled</strong>Activities will appear here when they are added.</div>';
      }
      setConnected();
    }).catch(showLoadError);
  }
  function wireLogout() {
    const button = document.getElementById("logoutButton");
    if (!button) return;
    button.addEventListener("click", function (event) {
      event.preventDefault();
      api("/logout", { method: "POST" }).then(function () {
        window.location.href = "login.html";
      }).catch(showLoadError);
    });
  }
  function openEditor(title, description, fields, onSubmit) {
    const dialog = document.getElementById("editorDialog");
    const form = document.getElementById("editorForm");
    if (!dialog || !form) return;
    document.getElementById("dialogTitle").textContent = title;
    document.getElementById("dialogDescription").textContent = description;
    const grid = document.getElementById("dialogFields");
    grid.innerHTML = fields.map(function (field) {
      const full = field.full ? " full" : "";
      const value = field.value != null ? field.value : "";
      const required = field.required === false ? "" : " required";
      let control;
      if (field.options) {
        control = '<select id="' + attr(field.id) + '" name="' + attr(field.id) + '"' + required + ">" +
          field.options.map(function (option) {
            const optionValue = typeof option === "object" ? option.value : option;
            const optionLabel = typeof option === "object" ? option.label : option;
            const selected = String(optionValue) === String(value) ? " selected" : "";
            return '<option value="' + attr(optionValue) + '"' + selected + ">" + attr(optionLabel) + "</option>";
          }).join("") + "</select>";
      } else {
        control = '<input id="' + attr(field.id) + '" name="' + attr(field.id) + '" type="' + attr(field.type || "text") + '" value="' + attr(value) + '"' +
          (field.min != null ? ' min="' + attr(field.min) + '"' : "") +
          (field.step != null ? ' step="' + attr(field.step) + '"' : "") +
          (field.placeholder ? ' placeholder="' + attr(field.placeholder) + '"' : "") + required + ">";
      }
      return '<div class="field' + full + '"><label for="' + attr(field.id) + '">' + attr(field.label) + "</label>" + control +
        (field.help ? '<span class="field-help">' + attr(field.help) + "</span>" : "") + "</div>";
    }).join("");
    const submit = async function (event) {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const result = await onSubmit(data);
        if (result !== false) dialog.close();
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    };
    form.onsubmit = submit;
    dialog.showModal();
    const first = grid.querySelector("input, select");
    if (first) first.focus();
  }

  function renderRooms() {
    const body = document.getElementById("roomsBody");
    if (!body) return;
    const search = (document.getElementById("roomSearch").value || "").trim().toLowerCase();
    const filter = document.getElementById("roomFilter").value;
    const results = state.rooms.filter(function (room) {
      const match = [room.id, room.number, room.type].join(" ").toLowerCase().includes(search);
      return match && (filter === "All statuses" || room.status === filter);
    });
    document.getElementById("roomCount").textContent = results.length + " of " + state.rooms.length + " rooms";
    body.innerHTML = results.length ? results.map(function (room) {
      return "<tr><td><span class=\"primary-cell\">" + attr(room.number) + "</span><span class=\"secondary-cell\">" + attr(room.id) + "</span></td>" +
        "<td>" + attr(room.type) + "</td><td>" + money.format(room.rate) + "</td><td>" + badge(room.status) + "</td>" +
        '<td><div class="row-actions"><button class="row-action" data-action="edit-room" data-id="' + attr(room.id) + '">Edit</button></div></td></tr>';
    }).join("") : '<tr><td colspan="5"><div class="empty-state"><strong>No rooms match</strong>Try a different search or status filter.</div></td></tr>';
  }
  function roomFields(room) {
    return [
      { id: "number", label: "Room number", value: room && room.number, placeholder: "e.g. 109" },
      { id: "type", label: "Room type", value: room && room.type, placeholder: "e.g. Garden Twin" },
      { id: "rate", label: "Rate per night (RWF)", type: "number", min: "0", step: "1000", value: room && room.rate },
      { id: "status", label: "Room status", value: room && room.status || "Available", options: ["Available", "Maintenance"] }
    ];
  }
  async function loadRooms() {
    state.rooms = await api("/rooms");
    renderRooms();
  }
  function wireRooms() {
    const body = document.getElementById("roomsBody");
    if (!body) return;
    loadRooms().then(setConnected).catch(showLoadError);
    document.getElementById("roomSearch").addEventListener("input", renderRooms);
    document.getElementById("roomFilter").addEventListener("change", renderRooms);
    document.getElementById("addRoomButton").addEventListener("click", function () {
      openEditor("Add a room", "Create a room record in the lodge database.", roomFields(), async function (data) {
        await api("/rooms", { method: "POST", body: { number: data.number, type: data.type, rate: Number(data.rate), status: data.status } });
        await loadRooms();
        toast("Room saved.");
      });
    });
    body.addEventListener("click", function (event) {
      const button = event.target.closest("[data-action='edit-room']");
      if (!button) return;
      const room = state.rooms.find(function (item) { return String(item.id) === button.dataset.id; });
      if (!room) return;
      openEditor("Edit room " + room.number, "Update this room record in the lodge database.", roomFields(room), async function (data) {
        await api("/rooms/" + room.id, { method: "PUT", body: { number: data.number, type: data.type, rate: Number(data.rate), status: data.status } });
        await loadRooms();
        toast("Room updated.");
      });
    });
  }

  function roomOptions() {
    return state.rooms.filter(function (room) { return room.status !== "Maintenance"; }).map(function (room) {
      return { value: room.id, label: room.number + " · " + room.type + " (" + room.status + ")" };
    });
  }
  function updateReservationRoomAvailability() {
    const hasRooms = roomOptions().length > 0;
    document.getElementById("addReservationButton").disabled = !hasRooms;
    document.getElementById("roomSelectionHint").hidden = hasRooms;
  }
  function renderReservations() {
    const body = document.getElementById("reservationsBody");
    if (!body) return;
    const search = (document.getElementById("reservationSearch").value || "").trim().toLowerCase();
    const filter = document.getElementById("reservationFilter").value;
    const results = state.reservations.filter(function (item) {
      const text = [item.id, item.guest, item.contact, item.room, item.source].join(" ").toLowerCase();
      return text.includes(search) && (filter === "All statuses" || item.status === filter);
    });
    document.getElementById("reservationCount").textContent = results.length + " of " + state.reservations.length + " reservations";
    body.innerHTML = results.length ? results.map(function (item) {
      return "<tr><td><span class=\"primary-cell\">" + attr(item.guest) + "</span><span class=\"secondary-cell\">" + attr(item.id) + " · " + attr(item.contact) + "</span></td>" +
        "<td>" + attr(item.room) + "</td><td>" + formatDate(item.checkIn) + '<span class="secondary-cell">to ' + formatDate(item.checkOut) + "</span></td>" +
        "<td>" + attr(item.source) + "</td><td>" + badge(item.status) + '</td><td><div class="row-actions"><button class="row-action" data-action="edit-reservation" data-id="' + attr(item.id) + '">Edit</button>' +
        (item.status !== "Cancelled" ? '<button class="row-action danger" data-action="cancel-reservation" data-id="' + attr(item.id) + '">Cancel</button>' : "") + "</div></td></tr>";
    }).join("") : '<tr><td colspan="6"><div class="empty-state"><strong>No reservations match</strong>Try another guest name, contact, or status.</div></td></tr>';
  }
  function reservationFields(item) {
    return [
      { id: "fullName", label: "Guest full name", value: item && item.guest },
      { id: "email", label: "Guest email", type: "email", value: item && item.email, required: false },
      { id: "phone", label: "Guest phone", type: "tel", value: item && item.phone, required: false },
      { id: "roomId", label: "Room", value: item && item.roomId, options: roomOptions() },
      { id: "source", label: "Booking source", value: item && item.source || "Phone", options: ["Phone", "WhatsApp", "Email", "Walk-in"] },
      { id: "checkIn", label: "Check-in date", value: item && item.checkIn, type: "date" },
      { id: "checkOut", label: "Check-out date", value: item && item.checkOut, type: "date" },
      { id: "status", label: "Reservation status", value: item && item.status || "Confirmed", options: ["Confirmed", "Pending"] }
    ];
  }
  async function loadReservations() {
    const results = await Promise.all([api("/rooms"), api("/reservations")]);
    state.rooms = results[0];
    state.reservations = results[1];
    updateReservationRoomAvailability();
    renderReservations();
  }
  function wireReservations() {
    const body = document.getElementById("reservationsBody");
    if (!body) return;
    loadReservations().then(setConnected).catch(showLoadError);
    document.getElementById("reservationSearch").addEventListener("input", renderReservations);
    document.getElementById("reservationFilter").addEventListener("change", renderReservations);
    document.getElementById("addReservationButton").addEventListener("click", function () {
      openEditor("New reservation", "Save a guest stay in the lodge database.", reservationFields(), async function (data) {
        if (data.checkOut <= data.checkIn) {
          toast("Check-out must be after check-in.");
          return false;
        }
        await api("/reservations", { method: "POST", body: Object.assign({}, data, { roomId: Number(data.roomId) }) });
        await loadReservations();
        toast("Reservation saved.");
      });
    });
    body.addEventListener("click", function (event) {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const item = state.reservations.find(function (record) { return String(record.id) === button.dataset.id; });
      if (!item) return;
      if (button.dataset.action === "cancel-reservation") {
        if (!window.confirm("Cancel this reservation?")) return;
        api("/reservations/" + item.id + "/cancel", { method: "PATCH" }).then(loadReservations).then(function () {
          toast("Reservation cancelled.");
        }).catch(showLoadError);
      } else if (button.dataset.action === "edit-reservation") {
        openEditor("Edit reservation " + item.id, "Update this guest stay in the lodge database.", reservationFields(item), async function (data) {
          if (data.checkOut <= data.checkIn) {
            toast("Check-out must be after check-in.");
            return false;
          }
          await api("/reservations/" + item.id, { method: "PUT", body: Object.assign({}, data, { roomId: Number(data.roomId) }) });
          await loadReservations();
          toast("Reservation updated.");
        });
      }
    });
    if (window.location.hash === "#new") {
      document.getElementById("addReservationButton").click();
    }
  }

  function renderActivities() {
    const body = document.getElementById("activitiesBody");
    if (!body) return;
    const search = (document.getElementById("activitySearch").value || "").trim().toLowerCase();
    const filter = document.getElementById("activityFilter").value;
    const results = state.activities.filter(function (item) {
      return [item.id, item.name, item.description].join(" ").toLowerCase().includes(search) &&
        (filter === "All statuses" || item.status === filter);
    });
    document.getElementById("activityCount").textContent = results.length + " of " + state.activities.length + " activities";
    body.innerHTML = results.length ? results.map(function (item) {
      const fill = Math.min(100, Math.round(item.booked / item.capacity * 100));
      const room = item.capacity - item.booked;
      return "<tr><td><span class=\"primary-cell\">" + attr(item.name) + "</span><span class=\"secondary-cell\">" + attr(item.description || "Scheduled activity") + "</span></td>" +
        "<td>" + formatDate(item.date, { day: "numeric", month: "short" }) + '<span class="secondary-cell">' + formatDate(item.date, { hour: "2-digit", minute: "2-digit" }) + "</span></td>" +
        "<td>" + item.booked + " / " + item.capacity + '<span class="secondary-cell">' + room + " spaces left</span>" +
        '<div class="capacity-track" style="margin-top:5px"><div class="capacity-fill' + (fill >= 90 ? " rust" : fill >= 70 ? " warm" : "") + '" style="width:' + fill + '%"></div></div></td>' +
        "<td>" + money.format(item.price) + "</td><td>" + badge(item.status) + '</td><td><div class="row-actions"><button class="row-action" data-action="edit-activity" data-id="' + attr(item.id) + '">Edit</button>' +
        '<button class="row-action" data-action="book-activity" data-id="' + attr(item.id) + '"' + (room < 1 || item.status === "Cancelled" ? " disabled" : "") + ">Book</button></div></td></tr>";
    }).join("") : '<tr><td colspan="6"><div class="empty-state"><strong>No activities match</strong>Try a different search or status filter.</div></td></tr>';
    renderBookings();
  }
  function renderBookings() {
    const body = document.getElementById("bookingsBody");
    if (!body) return;
    body.innerHTML = state.bookings.length ? state.bookings.map(function (item) {
      return "<tr><td><span class=\"primary-cell\">" + attr(item.guest) + "</span><span class=\"secondary-cell\">" + attr(item.id) + "</span></td>" +
        "<td>" + attr(item.activity) + "</td><td>" + formatDate(item.date) + "</td><td>" + item.participants + "</td><td>" + attr(item.source) + "</td><td>" + badge(item.status) +
        (item.status !== "Cancelled" ? '<div class="row-actions"><button class="row-action danger" data-action="cancel-booking" data-id="' + attr(item.id) + '">Cancel</button></div>' : "") + "</td></tr>";
    }).join("") : '<tr><td colspan="6"><div class="empty-state"><strong>No participant bookings yet</strong>Bookings will appear here after they are added.</div></td></tr>';
  }
  function activityFields(item) {
    return [
      { id: "name", label: "Activity name", value: item && item.name },
      { id: "description", label: "Description", value: item && item.description, full: true, required: false },
      { id: "scheduledAt", label: "Scheduled date and time", type: "datetime-local", value: item && item.date },
      { id: "capacity", label: "Participant capacity", type: "number", min: "1", step: "1", value: item && item.capacity },
      { id: "price", label: "Price per person (RWF)", type: "number", min: "0", step: "1000", value: item && item.price },
      { id: "status", label: "Activity status", value: item && item.status === "Cancelled" ? "Cancelled" : "Active", options: ["Active", "Cancelled"] }
    ];
  }
  async function loadActivities() {
    const results = await Promise.all([api("/activities"), api("/tour-bookings")]);
    state.activities = results[0];
    state.bookings = results[1];
    renderActivities();
  }
  function wireActivities() {
    const body = document.getElementById("activitiesBody");
    if (!body) return;
    loadActivities().then(setConnected).catch(showLoadError);
    document.getElementById("activitySearch").addEventListener("input", renderActivities);
    document.getElementById("activityFilter").addEventListener("change", renderActivities);
    document.getElementById("addActivityButton").addEventListener("click", function () {
      openEditor("Add activity", "Create a scheduled activity in the lodge database.", activityFields(), async function (data) {
        await api("/activities", { method: "POST", body: Object.assign({}, data, { capacity: Number(data.capacity), price: Number(data.price) }) });
        await loadActivities();
        toast("Activity saved.");
      });
    });
    body.addEventListener("click", function (event) {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const item = state.activities.find(function (record) { return String(record.id) === button.dataset.id; });
      if (!item) return;
      if (button.dataset.action === "edit-activity") {
        openEditor("Edit activity", "Update the schedule in the lodge database.", activityFields(item), async function (data) {
          await api("/activities/" + item.id, { method: "PUT", body: Object.assign({}, data, { capacity: Number(data.capacity), price: Number(data.price) }) });
          await loadActivities();
          toast("Activity updated.");
        });
      } else if (button.dataset.action === "book-activity") {
        if (item.booked >= item.capacity) return;
        openEditor("Book participants", "Register participants against this activity’s capacity.", [
          { id: "fullName", label: "Guest full name" },
          { id: "email", label: "Guest email", type: "email", required: false },
          { id: "phone", label: "Guest phone", type: "tel", required: false },
          { id: "participants", label: "Number of participants", type: "number", min: "1", step: "1", value: "1" },
          { id: "source", label: "Booking source", value: "Phone", options: ["Phone", "WhatsApp", "Email", "Walk-in"] }
        ], async function (data) {
          await api("/tour-bookings", { method: "POST", body: Object.assign({}, data, { activityId: item.id, participants: Number(data.participants) }) });
          await loadActivities();
          toast("Tour booking saved.");
        });
      }
    });
    const bookings = document.getElementById("bookingsBody");
    bookings.addEventListener("click", function (event) {
      const button = event.target.closest("[data-action='cancel-booking']");
      if (!button) return;
      const booking = state.bookings.find(function (item) { return String(item.id) === button.dataset.id; });
      if (!booking || booking.status === "Cancelled") return;
      if (!window.confirm("Cancel this tour booking?")) return;
      api("/tour-bookings/" + booking.id + "/cancel", { method: "PATCH" }).then(loadActivities).then(function () {
        toast("Tour booking cancelled.");
      }).catch(showLoadError);
    });
  }

  function wireLogin() {
    const form = document.getElementById("loginForm");
    if (!form) return;
    const password = document.getElementById("password");
    document.getElementById("passwordToggle").addEventListener("click", function () {
      const reveal = password.type === "password";
      password.type = reveal ? "text" : "password";
      this.textContent = reveal ? "Hide" : "Show";
      this.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
      password.focus();
    });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      api("/login", { method: "POST", body: { username: form.elements.username.value, password: form.elements.password.value } })
        .then(function () { window.location.href = "index.html"; })
        .catch(function (error) { toast(error.message); })
        .finally(function () { submit.disabled = false; });
    });
  }

  setDynamicDate();
  const isLoginPage = Boolean(document.getElementById("loginForm"));
  if (isLoginPage) {
    wireLogin();
  } else {
    api("/session").then(function (result) {
      document.querySelectorAll("[data-staff-name]").forEach(function (item) { item.textContent = result.user.username; });
      setConnected();
      wireDashboard();
      wireRooms();
      wireReservations();
      wireActivities();
      wireLogout();
    }).catch(showLoadError);
  }
}());
