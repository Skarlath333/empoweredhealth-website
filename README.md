# Empowered Health website

Source for www.empoweredhealthtn.com, a static site served by GitHub Pages from the `docs/` folder on `main`.

- Page content lives in `src/*.html` (each file starts with `title:`, `description:` and `path:` lines).
- Shared header, footer and page shell live in `build.py`.
- Styles and images live in `docs/assets/`.

To change the site, edit `src/` or `build.py`, run `python3 build.py`, and commit the updated `docs/` folder.

## New patient forms

- `patient-forms/` (new patients) and `patient-forms/peptide/` (peptide consent) let patients fill in their information, add license photos and e-sign the practice's consent forms. Both pages are `noindex` and not linked from the menu yet.
- The consent wording lives in `src/consents/*.html`, generated word for word from the practice's Word files with `python3 tools/consent_to_html.py <form.docx> <id> > src/consents/<id>.html`. After generating, re-apply the practice's filled-in values (payment, cancellation, cash pay, privacy contact) that replaced the Word files' bracketed placeholders, and keep `notice-of-privacy-practices` in step with Part B. Bump `FORMS_VERSION` in `build.py` after any wording change.
- Sending is off until `PATIENT_INTAKE_URL` (and the intake key and Cloudflare Turnstile site key) are set in `build.py`. Ledgerline must have a signed BAA and its write-only intake endpoint live first. Patient data is never stored on this site, in the repo, or in the browser.
