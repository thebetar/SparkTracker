# SparkTracker

A simple, anonymous event tracking library.

## Installation

Add the following script tag to the `<head>` or just before the closing `</body>` tag of your website:

```html
<script src="https://cdn.jsdelivr.net/gh/thebetar/SparkTracker@master/dist/spark-tracker.min.js"></script>
```

_Note: `@master` follows the latest commit (jsDelivr caches branches for up to 12 hours). For production, pin a release tag (e.g. `@v1.1.0`)._

The script can be loaded `async` or `defer`, it also works when it is added after the window `load` event.

## Events

| `name`                    | When                                                          | `scroll`             | `duration`      |
| ------------------------- | ------------------------------------------------------------- | -------------------- | --------------- |
| `page_load`               | Page load, and every route change of a single page app        | 0                    | 0               |
| `button_click`            | Click on `<button>`, `<a>`, `input[type=button]`              | max scroll in px     | active seconds  |
| `form_submit`             | A form is submitted                                           | max scroll in px     | active seconds  |
| `scroll_depth_pixel`      | 100px and 500px reached (once per page)                       | the milestone        | active seconds  |
| `scroll_depth_percentage` | 25%, 50%, 75% and 100% reached (once per page, scrollable pages only) | the milestone | active seconds  |
| `session_end`             | Tab hidden, page left, or route changed                       | max scroll in px     | active seconds  |

`duration` is the time the page was **visible**, a tab left open in the background does not count. A page can send more than one
`session_end` (every time the tab is hidden), use the latest one per `metadata.page_id`.

### `metadata` (schema version 2)

| key                              | Description                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| `v`                              | Metadata schema version, `2`. Rows without it come from the first version of the tracker |
| `session_id`                     | Per tab, rotates after 30 minutes of inactivity                                        |
| `page_id`                        | One per page view, ties scroll, click and `session_end` events to their `page_load`     |
| `elapsed`                        | Wall clock seconds since the page started                                              |
| `reason`                         | On `session_end`: `hidden`, `pagehide` or `route`                                      |
| `spa`, `scrollable`, `perf`      | On `page_load`: SPA route change, page taller than the viewport, navigation timing      |
| `is_dev`                         | Event came from localhost, filter these out in analysis                                |
| `viewport`, `dpr`                | Viewport size and device pixel ratio                                                   |
| `utm`                            | Campaign parameters of the landing page                                                |
| `element`                        | Clicked element: tag, id, name, text (max 80 chars), `href` and `outbound` for links    |
| `form`                           | Form id, name, action and `fields` (`name`, `type`, `filled`)                          |

## Privacy

-   No cookies. An anonymous random id is stored in `localStorage`.
-   Query strings and hashes are removed from `url`, `referrer`, link and form action URLs.
-   Form **values are never sent**, only which fields were filled in.
-   Bots, automated browsers and prerendered pages are not tracked.
-   Visitors with Do Not Track or Global Privacy Control enabled are not tracked.

## Documentation

-   [`docs/data-plan.md`](docs/data-plan.md): analysis of the collected data and the plan to improve it.
-   [`supabase/`](supabase/): SQL from that plan (cleanup, schema migration, views). Not applied yet, test on a Supabase branch first.

## Development

```bash
npm install
npm test
npm run build   # writes dist/spark-tracker.min.js, commit it
```
