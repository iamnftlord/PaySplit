"""Zero-dependency, standards-compliant PDF 1.4 generator for PaySplit receipts and statements."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable, Sequence

# Standard PDF WinAnsi Type1 fonts do not support U+20A6 (₦); render Naira cleanly as "NGN ".
def sanitize_pdf_text(text: str) -> str:
    """Normalize text for PDF Type1 WinAnsi encoding and escape parentheses/backslashes."""
    normalized = text.replace("₦", "NGN ").replace("•", "-").replace("→", "->")
    ascii_safe = normalized.encode("latin-1", errors="replace").decode("latin-1")
    return (
        ascii_safe.replace("\\", "\\\\")
        .replace("(", "\\(")
        .replace(")", "\\)")
    )


@dataclass(frozen=True)
class PdfLine:
    """Single positioned/styled text line queued for PDF rendering."""

    text: str
    font: str = "F1"  # F1 = Helvetica, F2 = Helvetica-Bold, F3 = Courier
    size: int = 10
    x: int = 44
    y_step: int = 15
    color_rgb: tuple[float, float, float] = (0.06, 0.09, 0.16)
    rule_below: bool = False


class SimplePdfDocument:
    """Multi-page PDF 1.4 document writer with deterministic byte-offset xref table."""

    PAGE_WIDTH = 595
    PAGE_HEIGHT = 842
    TOP_Y = 795
    BOTTOM_MARGIN = 54

    def __init__(self) -> None:
        self._pages: list[list[str]] = [[]]
        self._cursor_y = self.TOP_Y

    def _ensure_space(self, needed_height: int) -> None:
        if self._cursor_y - needed_height < self.BOTTOM_MARGIN:
            self._pages.append([])
            self._cursor_y = self.TOP_Y

    def add_blank(self, height: int = 10) -> None:
        self._ensure_space(height)
        self._cursor_y -= height

    def add_line(self, line: PdfLine) -> None:
        self._ensure_space(line.y_step + (6 if line.rule_below else 0))
        cmds = self._pages[-1]
        r, g, b = line.color_rgb
        safe = sanitize_pdf_text(line.text)
        cmds.append(
            f"BT /{line.font} {line.size} Tf {r:.3f} {g:.3f} {b:.3f} rg "
            f"1 0 0 1 {line.x} {self._cursor_y} Tm ({safe}) Tj ET"
        )
        if line.rule_below:
            rule_y = self._cursor_y - 5
            cmds.append(
                f"0.85 0.87 0.90 RG 0.75 w 44 {rule_y} m {self.PAGE_WIDTH - 44} {rule_y} l S"
            )
            self._cursor_y -= 6
        self._cursor_y -= line.y_step

    def add_key_value(self, label: str, value: str, *, bold_value: bool = False) -> None:
        self._ensure_space(17)
        cmds = self._pages[-1]
        safe_label = sanitize_pdf_text(label)
        safe_value = sanitize_pdf_text(value)
        cmds.append(
            f"BT /F1 10 Tf 0.400 0.440 0.520 rg 1 0 0 1 44 {self._cursor_y} Tm ({safe_label}) Tj ET"
        )
        font_key = "F2" if bold_value else "F1"
        cmds.append(
            f"BT /{font_key} 10 Tf 0.060 0.090 0.160 rg 1 0 0 1 215 {self._cursor_y} Tm ({safe_value}) Tj ET"
        )
        self._cursor_y -= 17

    def add_lines(self, lines: Iterable[PdfLine]) -> None:
        for line in lines:
            self.add_line(line)

    def build_bytes(self) -> bytes:
        """Assemble valid `%PDF-1.4` bytes with accurate xref offsets."""
        objects: list[bytes] = []

        # Object ID layout:
        # 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, 5: F3 Courier
        # Then for each page i: content stream (6 + 2*i) and Page dict (6 + 2*i + 1)
        page_obj_ids = [6 + 2 * i + 1 for i in range(len(self._pages))]
        kids_str = " ".join(f"{pid} 0 R" for pid in page_obj_ids)

        objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
        objects.append(
            f"<< /Type /Pages /Kids [{kids_str}] /Count {len(self._pages)} >>".encode(
                "ascii"
            )
        )
        objects.append(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
        )
        objects.append(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
        )
        objects.append(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"
        )

        for idx, page_cmds in enumerate(self._pages):
            stream_id = 6 + 2 * idx
            stream_body = "\n".join(page_cmds).encode("latin-1")
            stream_obj = (
                f"<< /Length {len(stream_body)} >>\nstream\n".encode("ascii")
                + stream_body
                + b"\nendstream"
            )
            page_obj = (
                f"<< /Type /Page /Parent 2 0 R "
                f"/MediaBox [0 0 {self.PAGE_WIDTH} {self.PAGE_HEIGHT}] "
                f"/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> "
                f"/Contents {stream_id} 0 R >>"
            ).encode("ascii")
            objects.append(stream_obj)
            objects.append(page_obj)

        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: list[int] = [0]
        for obj_num, body in enumerate(objects, start=1):
            offsets.append(len(out))
            out.extend(f"{obj_num} 0 obj\n".encode("ascii"))
            out.extend(body)
            out.extend(b"\nendobj\n")

        xref_offset = len(out)
        total_objs = len(objects) + 1
        out.extend(f"xref\n0 {total_objs}\n".encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode("ascii"))

        out.extend(
            (
                f"trailer\n<< /Size {total_objs} /Root 1 0 R >>\n"
                f"startxref\n{xref_offset}\n%%EOF\n"
            ).encode("ascii")
        )
        return bytes(out)


def build_receipt_pdf(
    *,
    reference: str,
    transaction_type_label: str,
    status: str,
    amount_text: str,
    fee_text: str,
    currency: str,
    occurred_at_text: str,
    source_label: str,
    destination_label: str,
    description: str | None,
    provider_reference: str | None,
    linked_rule_name: str | None,
    linked_execution_ref: str | None,
) -> bytes:
    """Render a clean transaction receipt PDF for a successful transaction (11.5)."""
    doc = SimplePdfDocument()
    doc.add_line(
        PdfLine(
            text="PAYSPLIT",
            font="F2",
            size=16,
            y_step=18,
            color_rgb=(0.14, 0.60, 0.95),
        )
    )
    doc.add_line(
        PdfLine(
            text="Official Transaction Receipt",
            font="F2",
            size=14,
            y_step=20,
            rule_below=True,
        )
    )
    doc.add_blank(8)
    doc.add_key_value("Transaction Reference:", reference, bold_value=True)
    doc.add_key_value("Status:", status.upper(), bold_value=True)
    doc.add_key_value("Transaction Type:", transaction_type_label)
    doc.add_key_value("Amount:", f"{amount_text} ({currency})", bold_value=True)
    doc.add_key_value("Fee:", fee_text)
    doc.add_key_value("Date & Time:", occurred_at_text)
    doc.add_blank(6)
    doc.add_line(
        PdfLine(text="Party Details", font="F2", size=11, y_step=16, rule_below=True)
    )
    doc.add_blank(4)
    doc.add_key_value("Source:", source_label)
    doc.add_key_value("Destination:", destination_label)
    if description:
        doc.add_key_value("Description:", description[:85])
    if provider_reference:
        doc.add_key_value("Provider Reference:", provider_reference)
    if linked_execution_ref:
        doc.add_key_value("Split Execution:", linked_execution_ref)
    if linked_rule_name:
        doc.add_key_value("Split Rule:", linked_rule_name)

    doc.add_blank(14)
    doc.add_line(
        PdfLine(
            text="Generated from PaySplit's immutable double-entry ledger.",
            font="F1",
            size=9,
            y_step=14,
            color_rgb=(0.40, 0.44, 0.52),
        )
    )
    return doc.build_bytes()


def build_statement_pdf(
    *,
    account_holder: str,
    period_label: str,
    generated_at_text: str,
    opening_balance_text: str,
    salary_received_text: str,
    internal_wallet_alloc_text: str,
    beneficiary_payouts_text: str,
    fees_text: str,
    closing_balance_text: str,
    rows: Sequence[dict[str, str]],
) -> bytes:
    """Render a reconciled PaySplit PDF statement for a chosen date range (11.6)."""
    doc = SimplePdfDocument()
    doc.add_line(
        PdfLine(
            text="PAYSPLIT ACCOUNT STATEMENT",
            font="F2",
            size=15,
            y_step=18,
            color_rgb=(0.14, 0.60, 0.95),
        )
    )
    doc.add_line(
        PdfLine(
            text=f"Account Holder: {account_holder}   |   Period: {period_label}",
            font="F1",
            size=10,
            y_step=15,
        )
    )
    doc.add_line(
        PdfLine(
            text=f"Generated: {generated_at_text}",
            font="F1",
            size=9,
            y_step=15,
            color_rgb=(0.40, 0.44, 0.52),
            rule_below=True,
        )
    )
    doc.add_blank(8)
    doc.add_line(
        PdfLine(text="Ledger Reconciliation Summary", font="F2", size=11, y_step=16)
    )
    doc.add_key_value("Opening Combined Balance:", opening_balance_text, bold_value=True)
    doc.add_key_value("Confirmed Salary Received (+):", salary_received_text)
    doc.add_key_value("Internal Wallet Allocations:", internal_wallet_alloc_text)
    doc.add_key_value("Beneficiary Payouts (-):", beneficiary_payouts_text)
    doc.add_key_value("Total Fees (-):", fees_text)
    doc.add_key_value("Closing Combined Balance:", closing_balance_text, bold_value=True)

    doc.add_blank(10)
    doc.add_line(
        PdfLine(
            text=f"Transactions ({len(rows)} entries)",
            font="F2",
            size=11,
            y_step=16,
            rule_below=True,
        )
    )
    doc.add_line(
        PdfLine(
            text="Date         Reference             Type            Status      Amount",
            font="F3",
            size=8,
            y_step=13,
            color_rgb=(0.40, 0.44, 0.52),
        )
    )
    if not rows:
        doc.add_line(
            PdfLine(
                text="No transactions recorded in this date range.",
                font="F1",
                size=10,
                y_step=15,
            )
        )
    else:
        for row in rows:
            line_main = (
                f"{row['date'][:10]:<12} "
                f"{row['reference'][:20]:<21} "
                f"{row['type'][:14]:<15} "
                f"{row['status'][:10]:<11} "
                f"{row['amount']}"
            )
            doc.add_line(PdfLine(text=line_main, font="F3", size=8, y_step=12))
            detail_line = f"   {row['source']} -> {row['destination']}"
            doc.add_line(
                PdfLine(
                    text=detail_line[:92],
                    font="F1",
                    size=8,
                    y_step=12,
                    color_rgb=(0.40, 0.44, 0.52),
                )
            )
    return doc.build_bytes()
