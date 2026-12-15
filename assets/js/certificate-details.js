(function () {
  const getCertificateById = window.PortfolioData ? window.PortfolioData.getCertificateById : async () => null;

  function getIdFromQuery() {
    const params = new URLSearchParams(window.location.search);
    return Number(params.get("id") || 0);
  }

  function renderNotFound() {
    const titleEl = document.getElementById("certificateTitle");
    if (titleEl) titleEl.textContent = "Certificate not found";
    const sumEl = document.getElementById("certificateSummary");
    if (sumEl) sumEl.textContent = "The selected certificate does not exist.";
    const descEl = document.getElementById("certificateDescription");
    if (descEl) descEl.textContent = "Please go back and select another certificate.";
  }

  function appendMetaBox(grid, iconClass, labelText, valueText) {
    if (!grid || !valueText) return;

    const box = document.createElement("div");
    box.className = "meta-box";

    const label = document.createElement("span");
    label.className = "meta-label";
    const icon = document.createElement("i");
    icon.className = iconClass;
    label.appendChild(icon);
    label.appendChild(document.createTextNode(` ${labelText}`));

    const value = document.createElement("span");
    value.className = "meta-value";
    value.textContent = valueText;

    box.appendChild(label);
    box.appendChild(value);
    grid.appendChild(box);
  }

  async function init() {
    const id = getIdFromQuery();
    if (!id) {
      renderNotFound();
      return;
    }

    const certificate = await getCertificateById(id);
    if (!certificate) {
      renderNotFound();
      return;
    }

    document.title = `${certificate.title} | Certificate Details`;
    const titleEl = document.getElementById("certificateTitle");
    if (titleEl) titleEl.textContent = certificate.title;
    const sumEl = document.getElementById("certificateSummary");
    if (sumEl) sumEl.textContent = certificate.summary || "";
    const descEl = document.getElementById("certificateDescription");
    if (descEl) descEl.textContent = certificate.description || "No details available.";

    const imageEl = document.getElementById("certificateImage");
    if (imageEl) {
      imageEl.src = certificate.image_url || "assets/images/certificate-placeholder.svg";
      imageEl.alt = certificate.title || "Certificate image";
      imageEl.decoding = "async";
    }

    const issuedByEl = document.getElementById("issuedBy");
    if (issuedByEl) issuedByEl.textContent = certificate.issued_by || "-";

    const issuedOnEl = document.getElementById("issuedOn");
    if (issuedOnEl) issuedOnEl.textContent = certificate.issued_on || "-";

    const metaGrid = document.querySelector(".meta-info-grid");
    const extraMetaFields = [
      { key: "expires_on", icon: "fa-solid fa-calendar-xmark", label: "Expires On" },
      { key: "credential_id", icon: "fa-solid fa-id-card", label: "Credential ID" },
      { key: "certification_number", icon: "fa-solid fa-hashtag", label: "Certification No." },
      { key: "verification_status", icon: "fa-solid fa-circle-check", label: "Verification" }
    ];
    extraMetaFields.forEach((field) => {
      appendMetaBox(metaGrid, field.icon, field.label, certificate[field.key]);
    });

    const certificateLink = document.getElementById("certificateLink");
    if (certificateLink) certificateLink.href = certificate.certificate_url || "#";
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
