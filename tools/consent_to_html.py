"""Turns one of the practice's consent forms (.docx) into an HTML fragment for the patient forms pages.

Run: python3 tools/consent_to_html.py <form.docx> <form-id> > src/consents/<form-id>.html

The wording is copied exactly from the Word file. Only these lines are turned into controls:
  - "Patient name / Date of birth / Phone/email / Date / Provider" lines become filled-in boxes.
  - Lines that start with "[ ]" become checkboxes.
  - Signature lines become "Sign here" spots; personal-representative lines become optional fields.
  - "Label: ____" lines (the peptide treatment plan) become text boxes.
Bracketed notes such as "[Confirm notice period.]" or "$[amount]" are highlighted so they get filled in before launch.
"""
import html
import re
import sys

import docx


def esc_marks(text):
    out = html.escape(text, quote=False)
    out = re.sub(r"(\$?\[[^\]]+\])", r'<mark class="tbc">\1</mark>', out)
    out = re.sub(r"(https://[^\s<]+[^\s<.,])", r'<a href="\1" target="_blank" rel="noopener">\1</a>', out)
    return out


def slug(text):
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:40]


def main(path, form_id):
    doc = docx.Document(path)
    paras = [(p.style.name, p.text.strip()) for p in doc.paragraphs if p.text.strip()]
    out = []
    in_list = False
    sig_n = 0
    check_n = 0
    plan_n = 0
    head_done = False

    def close_list():
        nonlocal in_list
        if in_list:
            out.append("</ul>")
            in_list = False

    for i, (style, text) in enumerate(paras):
        if style == "Title":
            out.append(f'<h2 class="cf-title">{esc_marks(text)}</h2>')
            continue
        if not head_done and i == 1 and style == "Normal" and ":" not in text:
            out.append(f'<p class="cf-sub">{esc_marks(text)}</p>')
            continue
        if text.startswith("Patient name:"):
            out.append('<dl class="cf-fill">'
                       '<div><dt>Patient name</dt><dd data-fill="name"></dd></div>'
                       '<div><dt>Date of birth</dt><dd data-fill="dob"></dd></div>')
            continue
        if text.startswith("Phone/email:"):
            out.append('<div><dt>Phone/email</dt><dd data-fill="contact"></dd></div>'
                       '<div><dt>Date</dt><dd data-fill="today"></dd></div>')
            continue
        if text.startswith("Provider:"):
            out.append('<div><dt>Provider</dt><dd data-fill="provider"></dd></div></dl>')
            head_done = True
            continue
        if style.startswith("Heading"):
            close_list()
            out.append(f"<h3>{esc_marks(text)}</h3>")
            continue
        if style == "List Bullet":
            if not in_list:
                out.append("<ul>")
                in_list = True
            out.append(f"<li>{esc_marks(text)}</li>")
            continue
        close_list()
        if text.startswith("[ ]"):
            label = text[3:].strip()
            check_n += 1
            low = label.lower()
            if low.startswith("i consent to evaluation only") or low.startswith("i consent to hormone treatment"):
                val = "evaluation_only" if "evaluation only" in low else "hormone_treatment"
                out.append(f'<label class="cf-check"><input type="radio" name="{form_id}__hormone_choice" value="{val}" required data-label="{html.escape(label)}"><span>{esc_marks(label)}</span></label>')
            elif low.startswith("optional"):
                out.append(f'<label class="cf-check"><input type="checkbox" name="{form_id}__card_on_file" data-optional="card" data-label="{html.escape(label)}"><span>{esc_marks(label)}</span></label>')
            else:
                out.append(f'<label class="cf-check"><input type="checkbox" name="{form_id}__check_{check_n}" required data-label="{html.escape(label)}"><span>{esc_marks(label)}</span></label>')
            continue
        if text.startswith("Cardholder:"):
            sig_n += 1
            out.append('<div class="cf-card" data-card-fields hidden>'
                       f'<div class="field"><label for="{form_id}_cardholder">Cardholder</label><input id="{form_id}_cardholder" name="{form_id}__cardholder" autocomplete="cc-name"></div>'
                       f'<div class="field"><label for="{form_id}_last4">Last four digits</label><input id="{form_id}_last4" name="{form_id}__card_last4" inputmode="numeric" maxlength="4" pattern="[0-9]{{4}}"></div>'
                       f'<div class="cf-sign" data-sig="{form_id}__sig_{sig_n}" data-sig-label="Card-on-file authorization signature" data-optional="card"></div>'
                       "</div>")
            continue
        if "signature:" in text.lower() and "____" in text:
            sig_n += 1
            label = text.split(":")[0].strip()
            out.append(f'<div class="cf-sign" data-sig="{form_id}__sig_{sig_n}" data-sig-label="{html.escape(label)}"></div>')
            continue
        if text.lower().startswith("if signed by personal representative"):
            out.append(f'<div class="cf-rep" data-rep><p class="cf-rep-note">{esc_marks("If signed by personal representative:")}</p>'
                       '<div class="row2">'
                       f'<div class="field"><label>Printed name</label><input data-rep-name readonly></div>'
                       f'<div class="field"><label>Relationship / authority</label><input data-rep-rel readonly></div>'
                       "</div></div>")
            continue
        m = re.match(r"^([^:]{3,120}):\s*(\(.*?\))?\s*_{5,}\s*$", text)
        if m:
            plan_n += 1
            label = m.group(1).strip()
            hint = m.group(2) or ""
            fid = f"{form_id}_plan_{plan_n}"
            out.append(f'<div class="field cf-plan"><label for="{fid}">{esc_marks(label)}{(" " + esc_marks(hint)) if hint else ""}</label>'
                       f'<textarea id="{fid}" name="{form_id}__plan_{slug(label)}" rows="2" required data-label="{html.escape(label)}"></textarea></div>')
            continue
        if text.startswith("I acknowledge that I received or was offered a copy"):
            check_n += 1
            out.append(f'<label class="cf-check"><input type="checkbox" name="{form_id}__check_{check_n}" required data-label="{html.escape(text)}"><span>{esc_marks(text)}</span></label>')
            continue
        out.append(f"<p>{esc_marks(text)}</p>")
    close_list()
    print(f'<article class="consent-form" id="cf-{form_id}" data-form="{form_id}">')
    print("\n".join(out))
    print("</article>")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
