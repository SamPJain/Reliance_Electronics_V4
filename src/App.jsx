import Customer from "./Customer";
import Technician from "./FieldService";
import specificationConfig from "../specifications.json";
import React, { useState } from "react";
import emailjs from "@emailjs/browser";
import relianceElectronicsLogo from "./assets/reliance-electronics-logo.png";

import { FaPhoneAlt, FaWhatsapp, FaEnvelope } from "react-icons/fa";
import {
  PortalProvider,
  usePortal,
  ProductActions,
  RFQ,
  Compare,
  Admin,
  Chat,
  submitEnquiry,
} from "./Portal";
import "./portal.css";

import { NavLink, Routes, Route, Link, useParams } from "react-router-dom";

import { company, clients, benefits, legacyPosts } from "./data";

/* =========================================================
   CONTACT ACTIONS
========================================================= */

function ContactActions({ showLabels = true }) {
  const phone = company?.phone || "";
  const whatsapp = company?.whatsapp || "";
  const email = company?.email || "";

  const cleanPhone = phone.replace(/[^\d+]/g, "");
  const cleanWhatsApp = whatsapp.replace(/\D/g, "");

  return (
    <div className="contact-actions">
      {/* PHONE */}
      {phone && (
        <a
          href={`tel:${cleanPhone}`}
          className="contact-action phone-action"
          aria-label={`Call ${company.name}`}
          title="Call us"
        >
          <span className="contact-action-icon">
            <FaPhoneAlt />
          </span>

          {showLabels && (
            <span className="contact-action-content">
              <small>Call us</small>
              <strong>{phone}</strong>
            </span>
          )}
        </a>
      )}

      {/* WHATSAPP */}
      {whatsapp && (
        <a
          href={`https://wa.me/${cleanWhatsApp}`}
          target="_blank"
          rel="noopener noreferrer"
          className="contact-action whatsapp-action"
          aria-label={`WhatsApp ${company.name}`}
          title="Message on WhatsApp"
        >
          <span className="contact-action-icon">
            <FaWhatsapp />
          </span>

          {showLabels && (
            <span className="contact-action-content">
              <small>WhatsApp</small>
              <strong>{whatsapp}</strong>
            </span>
          )}
        </a>
      )}

      {/* EMAIL */}
      {email && (
        <a
          href={`mailto:${email}`}
          className="contact-action email-action"
          aria-label={`Email ${company.name}`}
          title="Send email"
        >
          <span className="contact-action-icon">
            <FaEnvelope />
          </span>

          {showLabels && (
            <span className="contact-action-content">
              <small>Email us</small>
              <strong>{email}</strong>
            </span>
          )}
        </a>
      )}
    </div>
  );
}

/* =========================================================
   LAYOUT
========================================================= */

function Layout({ children }) {
  const [open, setOpen] = useState(false);

  const closeMenu = () => setOpen(false);

  return (
    <div className="app">
      {/* TOP BAR */}
      <div className="topbar">
        <div className="container topbar-inner">
          <span>OEM security equipment since 1996</span>

          <div className="top-contact-icons">
            {company?.phone && (
              <a
                href={`tel:${company.phone.replace(/[^\d+]/g, "")}`}
                aria-label="Call Reliance Electronics"
                title={company.phone}
              >
                <FaPhoneAlt />
              </a>
            )}

            {company?.whatsapp && (
              <a
                href={`https://wa.me/${company.whatsapp.replace(/\D/g, "")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="top-whatsapp"
                aria-label="Message Reliance Electronics on WhatsApp"
                title="WhatsApp"
              >
                <FaWhatsapp />
              </a>
            )}

            {company?.email && (
              <a
                href={`mailto:${company.email}`}
                aria-label="Email Reliance Electronics"
                title={company.email}
              >
                <FaEnvelope />
              </a>
            )}
          </div>
        </div>
      </div>

      {/* NAVIGATION */}
      <header className="header">
        <div className="container nav">
          <Link to="/" className="brand" onClick={closeMenu}>
            <img
              className="brand-logo"
              src={relianceElectronicsLogo}
              alt="Reliance Electronics"
            />
          </Link>

          <button
            className="menu-btn"
            onClick={() => setOpen((current) => !current)}
            aria-label="Toggle navigation"
            aria-expanded={open}
          >
            ☰
          </button>

          <nav className={open ? "nav-links open" : "nav-links"}>
            <NavLink to="/" end onClick={closeMenu}>
              Home
            </NavLink>

            <NavLink to="/about" onClick={closeMenu}>
              About
            </NavLink>

            <NavLink to="/products" onClick={closeMenu}>
              Products
            </NavLink>

            <NavLink to="/contact" onClick={closeMenu}>
              Contact
            </NavLink>

            <NavLink to="/compare" onClick={closeMenu}>
              Compare
            </NavLink>
            <NavLink to="/customer" onClick={closeMenu}>Customer portal</NavLink>
            <NavLink to="/rfq" onClick={closeMenu}>
              RFQ cart
            </NavLink>
            <Link className="nav-cta" to="/rfq" onClick={closeMenu}>
              Request a quote
              <span>↗</span>
            </Link>
          </nav>
        </div>
      </header>

      {/* MAIN */}
      <main>{children}</main>

      {/* FOOTER */}
      <footer className="footer">
        <div className="container footer-grid">
          {/* COMPANY */}
          <div>
            <div className="brand footer-brand">
              <img
                className="brand-logo"
                src={relianceElectronicsLogo}
                alt="Reliance Electronics"
              />
            </div>

            <p className="muted">
              Security and metal detection solutions engineered around practical
              field requirements.
            </p>

            <div className="footer-badge">30+ years of OEM experience</div>
          </div>

          {/* EXPLORE */}
          <div>
            <h4>Explore</h4>

            <Link to="/about">About</Link>

            <Link to="/products">Products</Link>

            <Link to="/contact">Contact</Link>

            <Link to="/technician">Technician portal</Link>
          </div>

          {/* CONTACT */}
          <div>
            <h4>Contact</h4>

            <p>{company?.address}</p>

            <div className="footer-contact-icons">
              {company?.phone && (
                <a
                  href={`tel:${company.phone.replace(/[^\d+]/g, "")}`}
                  aria-label="Call us"
                  title={company.phone}
                >
                  <FaPhoneAlt />
                </a>
              )}

              {company?.whatsapp && (
                <a
                  href={`https://wa.me/${company.whatsapp.replace(/\D/g, "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="footer-whatsapp"
                  aria-label="WhatsApp us"
                  title="WhatsApp"
                >
                  <FaWhatsapp />
                </a>
              )}

              {company?.email && (
                <a
                  href={`mailto:${company.email}`}
                  aria-label="Email us"
                  title={company.email}
                >
                  <FaEnvelope />
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="container footer-bottom">
          <span>
            © {new Date().getFullYear()} Reliance Electronics. All rights
            reserved.
          </span>

          <span>Redesigned React experience</span>
        </div>
      </footer>
    </div>
  );
}

/* =========================================================
   PRODUCT VISUAL
========================================================= */

function ProductVisual({ product }) {
  if (!product) {
    return (
      <div className="product-visual">
        <div className="product-placeholder">Product image unavailable</div>
      </div>
    );
  }

  return (
    <div className="product-visual">
      {product.image ? (
        <img
          src={product.image}
          alt={product.name || "Reliance Electronics product"}
          className="product-image"
          loading="lazy"
        />
      ) : (
        <div className="product-placeholder">{product.name}</div>
      )}
    </div>
  );
}

/* =========================================================
   HOME
========================================================= */

function Home() {
  const { products } = usePortal();
  return (
    <>
      {/* HERO */}
      <section className="hero">
        <div className="hero-orb orb-a"></div>
        <div className="hero-orb orb-b"></div>

        <div className="container hero-grid">
          <div className="hero-copy">
            <div className="eyebrow">
              <span></span>
              Security detection systems
            </div>

            <h1>
              Detection technology built for <em>real-world security.</em>
            </h1>

            <p className="hero-text">
              Reliable metal detection and inspection solutions from an
              experienced Indian OEM, serving security-focused applications
              since 1996.
            </p>

            <div className="hero-actions">
              <Link to="/products" className="btn btn-primary">
                Explore products
                <span>→</span>
              </Link>

              <Link to="/contact" className="btn btn-ghost">
                Talk to our team
              </Link>
            </div>

            <div className="hero-stats">
              <div>
                <strong>30+</strong>
                <span>Years OEM experience</span>
              </div>

              <div>
                <strong>ISO</strong>
                <span>9001:2008 certified</span>
              </div>

              <div>
                <strong>India</strong>
                <span>Nationwide delivery</span>
              </div>
            </div>
          </div>

          {/* HERO ART */}
          <div className="hero-art">
            <div className="scan-ring ring-1"></div>
            <div className="scan-ring ring-2"></div>
            <div className="scan-ring ring-3"></div>

            <div className="hero-device">
              <div className="hd-top"></div>

              <div className="hd-frame">
                <span></span>
                <span></span>
              </div>

              <div className="hd-base"></div>
            </div>

            <div className="floating-card card-top">
              <span className="pulse"></span>

              <div>
                <b>ACTIVE</b>
                <small>Screening system</small>
              </div>
            </div>

            <div className="floating-card card-bottom">
              <b>01</b>

              <span>
                Precision
                <br />
                screening
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* INTRODUCTION */}
      <section className="section intro">
        <div className="container intro-grid">
          <div>
            <div className="eyebrow dark">
              <span></span>
              Who we are
            </div>

            <h2>
              Three decades of <em>security expertise.</em>
            </h2>
          </div>

          <div>
            <p className="lead">
              Reliance Electronics has been a pioneer in safety equipment
              manufacturing since 1996 and introduced fourth-generation metal
              detectors in India.
            </p>

            <p>
              Its portfolio includes handheld, walk-through, deep-search and
              vehicle-inspection solutions, with a focus on dependable
              deployment and customer support.
            </p>

            <Link className="text-link" to="/about">
              Discover our story
              <span>→</span>
            </Link>
          </div>
        </div>
      </section>

      {/* PRODUCTS */}
      <section className="section dark-section">
        <div className="container">
          <div className="section-heading">
            <div>
              <div className="eyebrow">
                <span></span>
                Product portfolio
              </div>

              <h2>
                Security tools for <em>different checkpoints.</em>
              </h2>
            </div>

            <Link className="text-link light" to="/products">
              View all products →
            </Link>
          </div>

          <div className="product-grid">
            {products.slice(0, 4).map((product) => (
              <Link
                to={`/products/${product.slug}`}
                className="product-card"
                key={product.id || product.slug}
              >
                <ProductVisual product={product} />

                <div className="product-card-copy">
                  <small>{product.category}</small>

                  <h3>{product.name}</h3>
                  {product.specifications?.model && <small>Model: {product.specifications.model}</small>}

                  <span className="arrow">↗</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* BENEFITS */}
      <section className="section benefits">
        <div className="container">
          <div className="section-heading">
            <div>
              <div className="eyebrow dark">
                <span></span>
                Why Reliance
              </div>

              <h2>
                Support that goes <em>beyond the device.</em>
              </h2>
            </div>
          </div>

          <div className="benefit-grid">
            {benefits.map(([number, title, body]) => (
              <div className="benefit" key={number}>
                <span>{number}</span>

                <h3>{title}</h3>

                <p>{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CLIENTS */}
      <section className="section clients-section">
        <div className="container">
          <div className="section-heading">
            <div>
              <div className="eyebrow dark">
                <span></span>
                Our clients
              </div>

              <h2>
                Trusted across <em>industries and institutions.</em>
              </h2>
            </div>
          </div>

          <div className="clients-grid">
            {clients.map((client) => (
              <div className="client-card" key={client.name + client.image}>
                <img
                  className="client-logo"
                  src={client.image}
                  alt={`${client.name} client logo`}
                  loading="lazy"
                />
              </div>
            ))}
          </div>

          <p className="clients-note">
            Logos featured in the Our Clients section of the original Reliance
            Electronics website.
          </p>
        </div>
      </section>

      {/* CTA */}
      <section className="section quote-band">
        <div className="container quote-grid">
          <div>
            <div className="eyebrow">
              <span></span>
              Need the right setup?
            </div>

            <h2>Tell us what you're securing.</h2>
          </div>

          <Link to="/contact" className="btn btn-light">
            Request a quotation
            <span>→</span>
          </Link>
        </div>
      </section>
    </>
  );
}

/* =========================================================
   ABOUT
========================================================= */

function About() {
  return (
    <PageShell
      eyebrow="About Reliance Electronics"
      title={
        <>
          Experience that <em>keeps evolving.</em>
        </>
      }
      intro="The redesigned page retains the company information published on the existing About page while presenting it in a clearer, more modern structure."
    >
      <section className="section">
        <div className="container story-grid">
          <div className="story-number">
            1996
            <span>—</span>
            NOW
          </div>

          <div>
            <h2>Built around dependable detection.</h2>

            <p className="lead">
              Reliance Electronics has been a pioneer in safety equipment
              manufacturing since 1996. The company states that it was the first
              to introduce fourth-generation metal detectors in India.
            </p>

            <p>
              Its stated mission is to provide a wide range of cutting-edge
              metal detection solutions, including Hand Held Metal Detectors,
              Door Frame Metal Detectors, Deep Search Metal Detectors, Under
              Vehicle Search Mirrors, Letter Bomb Detectors and related
              solutions.
            </p>

            <div className="cert-card">
              <div className="cert-icon">ISO</div>

              <div>
                <b>{company?.certification}</b>

                <span>
                  Quality certification highlighted on the existing website
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section soft-section">
        <div className="container">
          <div className="eyebrow dark">
            <span></span>
            Leadership
          </div>

          <div className="leader-card">
            <div className="leader-avatar">SM</div>

            <div>
              <small>Co-Founder & Managing Director</small>

              <h2>Santosh Mandlecha</h2>

              <p>
                The existing site describes Santosh Mandlecha as the driving
                force behind the company, with a focus on innovation and
                expanding its portfolio of security products.
              </p>
            </div>
          </div>
        </div>
      </section>
    </PageShell>
  );
}

/* =========================================================
   PRODUCTS
========================================================= */

function Products() {
  const { products } = usePortal();
  return (
    <PageShell
      eyebrow="Product portfolio"
      title={
        <>
          Solutions for <em>security screening.</em>
        </>
      }
      intro="Browse the product categories listed on the existing Reliance Electronics website."
    >
      <section className="section products-page">
        <div className="container all-products">
          {products.map((product) => (
            <div key={product.slug}>
              <Link
                to={`/products/${product.slug}`}
                className="large-product"
                key={product.id || product.slug}
              >
                <ProductVisual product={product} />

                <div>
                  <small>{product.category}</small>

                  <h2>{product.name}</h2>
                  {product.specifications?.model && <small>Model: {product.specifications.model}</small>}

                  <p>{product.short}</p>

                  <span className="text-link">View product →</span>
                </div>
              </Link>
              <ProductActions product={product} />
            </div>
          ))}
        </div>
      </section>
    </PageShell>
  );
}

/* =========================================================
   PRODUCT DETAIL
========================================================= */

function ProductDetail() {
  const { products } = usePortal();
  const { slug } = useParams();

  const product = products.find((item) => item.slug === slug);

  if (!product) {
    return (
      <PageShell
        eyebrow="Product"
        title={
          <>
            Product <em>not found.</em>
          </>
        }
        intro="The requested product could not be found."
      >
        <section className="section">
          <div className="container">
            <Link to="/products" className="btn btn-primary">
              View all products →
            </Link>
          </div>
        </section>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow={`Products / ${product.category}`}
      title={
        <>
          {product.name} <em>for demanding searches.</em>
        </>
      }
      intro={product.short}
    >
      <section className="section detail-section">
        <div className="container detail-grid">
          <ProductVisual product={product} />

          <div className="detail-copy">
            <div className="eyebrow dark">
              <span></span>
              Product overview
            </div>

            <h2>{product.name}</h2>

            <p className="lead">{product.short}</p>

            <p>{product.description}</p>

            {product.features && product.features.length > 0 && (
              <div className="product-features">
                <h3>Key features</h3>

                <ul>
                  {product.features.map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>
              </div>
            )}

            <Link to="/contact" className="btn btn-primary">
              Request product details →
            </Link>
            <ProductActions product={product} />
          </div>
        </div>
      </section>
      <ProductSpecifications product={product} />
    </PageShell>
  );
}

function ProductSpecifications({ product }) {
  const specs = product.specifications || {};
  const fields = specificationConfig.fields.filter(({ key }) => {
    const value = String(specs[key] ?? "").trim();
    return value && !["not specified", "pdf not supplied", "not applicable", "n/a"].includes(value.toLowerCase());
  });
  if (!fields.length) return null;
  const groups = [...new Set(fields.map(({ group }) => group))];
  return (
    <section className="section product-specifications">
      <div className="container">
        <h2>Technical specifications</h2>
        {groups.map(group => (
          <div className="product-spec-group" key={group}>
            <h3>{group}</h3>
            <dl>
              {fields.filter(field => field.group === group).map(field => (
                <div className="product-spec-row" key={field.key}>
                  <dt>{field.label}{field.unit ? ` (${field.unit})` : ""}</dt>
                  <dd>{specs[field.key]}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        <p className="product-spec-note">Specifications may vary by configuration. Confirm current specifications with Reliance Electronics before purchase.</p>
      </div>
    </section>
  );
}

/* =========================================================
   CONTACT
========================================================= */

function Contact() {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionMessage, setSubmissionMessage] = useState("");

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmissionMessage("");

    const form = event.currentTarget;
    const enquiry = Object.fromEntries(new FormData(form));
    const serviceId =
      import.meta.env.VITE_EMAILJS_SERVICE_ID?.trim() || "service_3nnl98e";

    const templateId =
      import.meta.env.VITE_EMAILJS_TEMPLATE_ID?.trim() || "template_fmq4wrs";

    const publicKey =
      import.meta.env.VITE_EMAILJS_PUBLIC_KEY?.trim() || "x-EPY5RpFXkkT-hKA";
    setIsSubmitting(true);

    try {
      const templateParams = {
        from_name: enquiry.name,
        from_email: enquiry.email,
        reply_to: enquiry.email,
        company: enquiry.company || "Not provided",
        subject: enquiry.subject || "New Customer Enquiry",
        message: enquiry.message || "No additional message",
      };

      const [enquiryResult, emailResult] = await Promise.allSettled([
        submitEnquiry(enquiry),

        emailjs.send(serviceId, templateId, templateParams, {
          publicKey: publicKey,
        }),
      ]);

      // Database submission result
      if (enquiryResult.status === "fulfilled") {
        console.log("Enquiry saved successfully.");
      } else {
        console.error("Database submission failed:", enquiryResult.reason);
      }

      // Email notification result
      if (emailResult.status === "fulfilled") {
        console.log("Email sent successfully:", emailResult.value);
      } else {
        console.error("EmailJS notification failed:", emailResult.reason);

        console.error("EmailJS error status:", emailResult.reason?.status);

        console.error(
          "EmailJS error message:",
          emailResult.reason?.text || emailResult.reason?.message,
        );
      }

      if (
        enquiryResult.status === "rejected" &&
        emailResult.status === "rejected"
      ) {
        throw new Error(
          enquiryResult.reason?.message ||
            emailResult.reason?.text ||
            emailResult.reason?.message ||
            "Unable to submit enquiry",
        );
      }

      form.reset();

      if (emailResult.status === "fulfilled") {
        setSubmissionMessage("Thank you. Your enquiry has been received.");
      } else {
        console.error("EmailJS notification failed:", emailResult.reason);
        setSubmissionMessage(
          "Thank you. Your enquiry was saved, but the email notification could not be sent.",
        );
      }

      if (enquiryResult.status === "rejected") {
        console.error("Enquiry database save failed:", enquiryResult.reason);
      }
    } catch (error) {
      console.error("Enquiry failed:", error);
      setSubmissionMessage(
        "Unable to send your enquiry. Please try again later.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PageShell
      eyebrow="Contact"
      title={
        <>
          Let's build the right <em>security setup.</em>
        </>
      }
      intro="Reach Reliance Electronics for product information, quotations, installation support or application discussions."
    >
      <section className="section contact-section">
        <div className="container contact-grid">
          {/* CONTACT INFORMATION */}
          <div className="contact-info">
            <div className="contact-info-heading">
              <div className="eyebrow dark">
                <span></span>
                Get in touch
              </div>

              <h2>Contact our team</h2>

              <p>
                Reach us by phone, WhatsApp or email for product information,
                quotations and support.
              </p>
            </div>

            <ContactActions />

            <div className="contact-address">
              <span className="contact-address-icon">⌖</span>

              <div>
                <small>Works</small>

                <strong>{company?.address}</strong>
              </div>
            </div>
          </div>

          {/* CONTACT FORM */}
          <form className="contact-form" onSubmit={handleSubmit}>
            <div className="form-row">
              <label>
                Name
                <input
                  type="text"
                  name="name"
                  placeholder="Your name"
                  required
                />
              </label>

              <label>
                Company
                <input type="text" name="company" placeholder="Company name" />
              </label>
            </div>

            <label>
              Email
              <input
                type="email"
                name="email"
                placeholder="you@company.com"
                required
              />
            </label>

            <label>
              What do you need?
              <select name="subject" defaultValue="" required>
                <option value="" disabled>
                  Select an option
                </option>

                <option value="Product information">Product information</option>

                <option value="Request a quotation">Request a quotation</option>

                <option value="Installation / service">
                  Installation / service
                </option>

                <option value="Other">Other</option>
              </select>
            </label>

            <label>
              Message
              <textarea
                name="message"
                rows="5"
                placeholder="Tell us about your application or requirement"
              />
            </label>

            <button
              className="btn btn-primary"
              type="submit"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Sending..." : "Send enquiry →"}
            </button>

            <p className="form-note" role="status" aria-live="polite">
              {submissionMessage ||
                "We'll reply to the email address you provide."}
            </p>
          </form>
        </div>
      </section>
    </PageShell>
  );
}

/* =========================================================
   LEGACY
========================================================= */

function Legacy() {
  return (
    <PageShell
      eyebrow="Legacy content"
      title={
        <>
          Existing content, <em>cleanly preserved.</em>
        </>
      }
      intro="The current site also exposes legacy WordPress-style shop and blog/category content. It is retained here so discovered page content is not silently discarded."
    >
      <section className="section">
        <div className="container legacy-grid">
          {/* SHOP */}
          <div className="legacy-panel">
            <div className="eyebrow dark">
              <span></span>
              Existing shop data
            </div>

            <h2>Shop</h2>

            <p>
              The current shop page reports two entries named "Fresh Red
              Watermelon" and "Fresh Yellow Malta". These appear inconsistent
              with the company's security-equipment catalog, so they are
              preserved as legacy data rather than presented as Reliance
              products.
            </p>

            <div className="legacy-row">
              <b>Fresh Red Watermelon</b>

              <span>$120.00</span>
            </div>

            <div className="legacy-row">
              <b>Fresh Yellow Malta</b>

              <span>$20.00</span>
            </div>
          </div>

          {/* POSTS */}
          <div className="legacy-panel">
            <div className="eyebrow dark">
              <span></span>
              Existing posts
            </div>

            <h2>Technology / Uncategorized</h2>

            {legacyPosts.map((post) => (
              <div className="post-row" key={post}>
                {post}

                <span>→</span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </PageShell>
  );
}

/* =========================================================
   PAGE SHELL
========================================================= */

function PageShell({ eyebrow, title, intro, children }) {
  return (
    <>
      <section className="page-hero">
        <div className="container">
          <div className="eyebrow">
            <span></span>
            {eyebrow}
          </div>

          <h1>{title}</h1>

          <p>{intro}</p>
        </div>
      </section>

      {children}
    </>
  );
}

/* =========================================================
   APP ROUTING
========================================================= */

function App() {
  return (
    <PortalProvider>
      <Layout>
        <Routes>
          <Route path="/rfq" element={<RFQ />} />
          <Route path="/compare" element={<Compare />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/customer" element={<Customer />} />
          <Route path="/technician" element={<Technician />} />

          <Route path="/" element={<Home />} />

          <Route path="/about" element={<About />} />

          <Route path="/products" element={<Products />} />

          <Route path="/products/:slug" element={<ProductDetail />} />

          <Route path="/contact" element={<Contact />} />

          <Route path="/shop" element={<Legacy />} />

          <Route path="/category/uncategorized" element={<Legacy />} />

          <Route path="/category/technology" element={<Legacy />} />

          <Route path="*" element={<Home />} />
        </Routes>

        <Chat />
      </Layout>
    </PortalProvider>
  );
}

export default App;
