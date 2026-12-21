# Terms-of-use review: GSRTC and Tanna Travels

Reviewed on **2026-12-21** from the public pages below. This is a plain-language summary by the maintainer, **not legal advice**
and not a permission from either operator. Pages change: re-check the live source before each release and when a site changes.
See also `DISCLAIMER.md`.

## Summary

| | GSRTC (gsrtc.in) | Tanna Travels (tannabus.in) |
|---|---|---|
| Rules on bots, scripts, scraping or automated booking | **None found** in the pages read | **None found** |
| Rules on resale / commercial use | Not stated for customers. Agents have a separate registration and terms page (not read) | Not stated |
| Booking for someone else | Not addressed. Correct passenger name, mobile and email are required; the ticket is sent by SMS/WhatsApp | Not addressed. A valid photo ID of at least one passenger is needed at boarding |
| Seat holds | Hold lasts about 15 minutes (observed on the site) | Not stated |
| Liability | Limited: no responsibility for SMS not received (DND, network, operator or technical issues); refunds per GSRTC rules | Broad disclaimers: luggage loss or damage, delays, breakdowns; may change the cancellation policy without notice |
| Privacy | Collects visitor domain/IP for statistics; personal data (name, address, phone) only when needed; no detail on sharing, retention or cookies | Says it does not sell or rent personal data, and that contact details are not shared; consents to SMS/email/phone contact when booking |

**Reading of the result.** Silence is not permission. Neither site grants a right to automated access, and either can restrict it at any
time (the pages say the sites may change their policies). The booking is made by the user, with their own details, in a visible
browser, and the user pays manually; that is the project's design and the reason it is not a bulk tool. Do not use it for bulk,
repeated or speculative seat holds, or resale.

## GSRTC

Sources read (HTTP 200, 2026-12-21):
- Home page: https://gsrtc.in/site/ (footer, "Important Information" and "General Advisory" notices)
- Booking policies: https://gsrtc.in/site/downloads/innerPages/termsConditions.html (English, Gujarati, Hindi)
- Privacy policy: https://gsrtc.in/site/downloads/innerPages/privacyPolicy.html

Points that affect users of this software:
- Maximum 6 seats per ticket; the passenger must give a correct name, mobile number and email.
- Online and mobile bookings get a 1% discount (policy dated 11 June 2022); this is shown by the site, not the software.
- Cancellation and refund rules are inside the booking-policies page; refunds are "as per GSRTC rules".
- No separate Terms of Use, Disclaimer or cancellation page exists beyond the above.

**Not read (open items):** the Booking Policy and Service Regulation PDFs hosted on Google Drive (linked from the home page), and the agent
registration terms (https://gsrtc.in/OPRSOnline/jsp/franchiseeTerms&Conditions.jsp). Read them before the first public release.

## Tanna Travels

The site is a JavaScript app, so the pages were read in a headless browser. Sources (2026-12-21):
- Terms and conditions: https://tannabus.in/#/TermsAndConditions
- Privacy policy: https://tannabus.in/#/PrivacyPolicy
- Cancellation / modify ticket: https://tannabus.in/#/ModifyTicket (linked; the rules themselves are in the terms page)

Points that affect users of this software:
- Passengers must report 15 minutes before departure; no-shows are not refunded. A valid photo ID is required at boarding.
- Cancellation is allowed up to 30 minutes before departure, only through the site's own cancellation form (not at any branch or agent).
  Refund is 40% (30 min to 2 h), 60% (2 to 6 h), 80% (6 to 12 h) or 95% (more than 12 h) of the fare, credited in 7 to 10 working days.
  Tanna may change this policy at any time without notice.
- By booking, the customer consents to contact by SMS, email or phone.
- Baggage up to 15 kg per passenger; no pets.

## Before publishing

1. Read the GSRTC PDFs and agent terms listed above, and record the result here.
2. Decide whether to write to each operator, say what the tool does (the user books and pays personally, one booking at a time), and ask whether
   it is acceptable. Keep any reply with this file. This is the only way to turn "not mentioned" into a clear yes or no.
3. Keep the README and package description neutral: no operator logos, no wording that implies affiliation (see `DISCLAIMER.md`).
4. If either operator objects or adds a ban on automation, remove that platform (or stop publishing) and update the disclaimer.
