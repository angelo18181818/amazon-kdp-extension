# KDP Amazon Scanner (Firefox)

![Tampermonkey](https://img.shields.io/badge/Tampermonkey-Userscript-black?style=for-the-badge)
![Version](https://img.shields.io/badge/version-3.1.2-gold?style=for-the-badge)
![Amazon](https://img.shields.io/badge/Amazon-KDP%20Research-orange?style=for-the-badge)
![License](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)

**Research books without opening every product page.**

KDP Amazon Scanner is a Tampermonkey userscript for Firefox that brings sales rankings, ratings, review counts, and publisher signals into Amazon listings. It adds a compact black-and-gold information panel above each recognized book cover, helping KDP researchers, authors, and self-publishers compare titles at a glance.

## Preview

Illustrative data shown in the panel:

```text
KDP   SP YES   REV ★ 4.6 (328)
BSR #12.540 Books
#42 Children's Books
#91 Education Workbooks
#155 Activity Books
```

Hover over the **SP** badge to see the publisher when available.

## Features

- **Sales rankings:** displays the first detected BSR and up to four additional category rankings.
- **Ratings and review counts:** shows available customer review data.
- **French rankings:** reads Amazon.fr ranks written without a `#` or `n°` prefix, such as `12 345 en Livres`.
- **Publisher signals:** identifies recognized independent-publishing labels.
- **Above-cover panels:** keeps research data next to the corresponding book.
- **Amazon Books Store support:** recognizes the newer book cards used on `/amz-books/store`.
- **Dynamic listings:** detects new or updated cards, including supported components with open shadow roots.
- **Three simultaneous requests:** loads multiple product pages together.
- **Per-page caching:** reuses results for repeated ASINs and shares requests already in progress.
- **Manual rescan:** retry failed requests from the Tampermonkey menu.

## Installation

1. Install and enable **Tampermonkey** in Firefox.
2. Open [`kdp-amazon-scanner.user.js`](./kdp-amazon-scanner.user.js) in this repository.
3. Click **Raw**. If Tampermonkey opens its installation screen, click **Install**.
4. Alternatively, create a new script in Tampermonkey, replace its contents with the complete code, and save.
5. Open a supported Amazon marketplace and browse book search results or Amazon Books Store.

Keep only one copy of the scanner enabled to avoid overlapping panels and duplicate requests.

## Reading the panel

| Label | Meaning |
| --- | --- |
| **BSR** | First detected sales rank and its category. |
| **REV** | Customer rating and available review count. |
| **SP YES** | The publisher matches a recognized independent-publishing label. |
| **SP NO** | A publisher was found, but it does not match those labels. |
| **SP ?** | Publisher information was not found. |
| **—** | The corresponding data was unavailable or could not be parsed. |

**SP is a publisher-label check, not proof of KDP enrollment.** An independently published book may use its own imprint, so `SP NO` does not rule out self-publishing.

The panel reflects the ASIN and edition scanned. Rankings can differ between paperback, hardcover, Kindle, and audiobook editions.

## Supported marketplaces

Amazon.com · Amazon.co.uk · Amazon.de · Amazon.fr · Amazon.it · Amazon.es · Amazon.ca · Amazon.com.au

The script is configured for the `www.amazon.*` addresses of these marketplaces. Data availability and parsing depend on the local language and page layout; not every layout is supported.

## What's new in v3.1.2

- Fixed BSR parsing on **Amazon.fr**, where ranks can appear without a `#` or `n°` prefix.
- Ignored the "Voir les 100 premiers" link so it is not mistaken for a ranking.
- Fixed ranks being cut short in table layouts when the label and number have no space between them.

## What's new in v3.1.0

- Added recognition of Amazon Books Store's `bds-unified-book-faceout` cards.
- Added ASIN extraction from `data-csa-c-item-id`.
- Positioned the panel outside the newer book component, above its cover.
- Increased concurrent product-page requests from **2 to 3**.
- Preserved one panel per recognized card when cards update or change ASIN.

Actual loading speed depends on Amazon's response times and your connection.

## Troubleshooting

**No panels appear**

Check that Tampermonkey and the scanner are enabled, that you are on a supported `www.amazon.*` address, and that only one scanner copy is active. Reload the page with **Ctrl+F5**. Some layouts may require an update to the script.

**A panel shows CAPTCHA, a network error, or a timeout**

Open the product page and complete any Amazon verification presented. Then open the Tampermonkey menu and select **KDP: ripeti scansione / riprova errori** to request fresh data.

**A value shows `—` or `SP ?`**

Amazon may omit that information, or the page structure may not be recognized. Missing values are not interpreted as zero rankings, zero reviews, or a confirmed publishing status.

## Privacy and limitations

The script requests product pages from the Amazon marketplace you are browsing. It uses no external analytics service and sends no research data to a separate backend. Its result cache stays in memory for the current page.

Amazon can change its markup or limit requests. The scanner does not bypass CAPTCHA, estimate sales, or guarantee complete coverage of all book listings. It is an independent project and is not affiliated with Amazon or Amazon KDP.

## Reporting an issue

Include the Amazon page URL, marketplace, browser, script version, and a screenshot. For incorrect data, include the affected ASIN and the value shown on the product page. Remove personal information from screenshots before sharing them.

## License

MIT.
