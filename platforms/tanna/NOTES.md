# Tanna Travels (tannabus.in): platform notes

Status: stable, all five stages automated. Adapter: [adapter.ts](adapter.ts). Facts for generated docs: [platform.json](platform.json).

## Quirks learned while building the adapter
- Single-page app with hash routing (`/#/`, `/#/AvailbleRoutes`). Wait for elements, not for navigation.
- City boxes are autocompletes that expose `role=option` items; the date box is read-only and must be set through the calendar widget.
- Opening a bus's seat panel replaces its "View Seats" button and keeps earlier seat clicks. The adapter re-runs the search to get a clean page when seats are changed.
- The Terms checkbox is custom-styled (the real `<input>` is hidden). The adapter clicks the label and verifies the resulting state.
- Passenger form: no age field. The third box is the read-only seat number.
- The payment gateway page is never touched.
