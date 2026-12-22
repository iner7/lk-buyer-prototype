/*
 * Динамическая генерация PDF-счёта под текущую заявку.
 * Использует jsPDF (assets/vendor/jspdf.umd.min.js) и встроенные шрифты PT Sans
 * (assets/invoice-font.js), чтобы кириллица корректно отображалась без сети.
 */
(function () {
  'use strict';

  const FAMILY = 'PTSans';
  const PAGE_W = 210;
  const PAGE_H = 297;
  const MARGIN = 15;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  const CONTENT_BOTTOM = 266;
  const FOOTER_Y = 279;

  const COLUMNS = {
    num: { x: MARGIN, w: 9 },
    name: { x: MARGIN + 10, w: 92 },
    qty: { x: MARGIN + 103, w: 18 },
    price: { x: MARGIN + 122, w: 25 },
    sum: { x: MARGIN + 148, w: 32 },
  };

  const moneyFormatter = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  function formatMoney(kopecks) {
    const value = Number.isFinite(kopecks) ? kopecks / 100 : 0;
    return moneyFormatter.format(value).replace(/[\u00a0\u202f]/g, ' ');
  }

  function formatOrderDate(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Europe/Moscow',
    }).format(date);
  }

  function joinParts(parts, separator) {
    return parts.filter((part) => part !== null && part !== undefined && String(part).trim() !== '')
      .map((part) => String(part).trim())
      .join(separator);
  }

  function isMatchedItem(item) {
    return item && item.status === 'matched'
      && Number.isFinite(item.unitPriceKopecks)
      && Number.isFinite(item.lineTotalKopecks);
  }

  function buildPartyLines(party, kind) {
    const data = party && typeof party === 'object' ? party : {};
    const ids = joinParts([
      data.inn ? `ИНН ${data.inn}` : '',
      data.kpp ? `КПП ${data.kpp}` : '',
      data.ogrn ? `ОГРН ${data.ogrn}` : '',
    ], ' · ');
    const contacts = joinParts([
      data.phone ? `Тел.: ${data.phone}` : '',
      data.email || '',
    ], ' · ');

    const lines = [
      { text: data.name || '—', bold: true, size: 10 },
      { text: ids, size: 8.1 },
      { text: data.address || '', size: 8.1 },
      { text: contacts, size: 8.1 },
    ];

    if (kind === 'seller') {
      lines.push(
        { text: data.bankName ? `Банк: ${data.bankName}` : '', size: 8.1 },
        {
          text: joinParts([
            data.bik ? `БИК ${data.bik}` : '',
            data.checkingAccount ? `Р/с ${data.checkingAccount}` : '',
          ], ' · '),
          size: 8.1,
        },
        { text: data.corrAccount ? `К/с ${data.corrAccount}` : '', size: 8.1 }
      );
    }

    return lines.filter((line) => line.text);
  }

  function registerFonts(doc) {
    const fonts = window.INVOICE_FONTS;
    if (!fonts || !fonts.regular || !fonts.bold) {
      throw new Error('Шрифты для PDF не загружены');
    }
    doc.addFileToVFS('PTSans-Regular.ttf', fonts.regular);
    doc.addFont('PTSans-Regular.ttf', FAMILY, 'normal');
    doc.addFileToVFS('PTSans-Bold.ttf', fonts.bold);
    doc.addFont('PTSans-Bold.ttf', FAMILY, 'bold');
  }

  function measurePartyBlock(doc, width, lines) {
    const textWidth = width - 8;
    let height = 8;
    lines.forEach((line) => {
      doc.setFont(FAMILY, line.bold ? 'bold' : 'normal');
      doc.setFontSize(line.size);
      const wrapped = doc.splitTextToSize(line.text, textWidth);
      const lineMm = line.size * 0.3528 * 1.3;
      height += wrapped.length * lineMm + 1;
    });
    return height + 3;
  }

  function drawPartyBlock(doc, x, y, width, height, title, lines) {
    doc.setDrawColor(214, 224, 234);
    doc.setFillColor(247, 250, 253);
    doc.roundedRect(x, y, width, height, 2, 2, 'FD');

    doc.setFont(FAMILY, 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(86, 103, 122);
    doc.text(title, x + 4, y + 5.5);

    let cursorY = y + 11.5;
    const textWidth = width - 8;
    lines.forEach((line) => {
      doc.setFont(FAMILY, line.bold ? 'bold' : 'normal');
      doc.setFontSize(line.size);
      doc.setTextColor(28, 39, 52);
      const wrapped = doc.splitTextToSize(line.text, textWidth);
      const lineMm = line.size * 0.3528 * 1.3;
      wrapped.forEach((part) => {
        doc.text(part, x + 4, cursorY);
        cursorY += lineMm;
      });
      cursorY += 1;
    });
  }

  function drawHeader(doc, order, invoice) {
    const orderDate = formatOrderDate(order.createdAt);
    const subtitle = orderDate
      ? `по заявке № ${order.number} от ${orderDate}`
      : `по заявке № ${order.number}`;

    doc.setTextColor(20, 35, 52);
    doc.setFont(FAMILY, 'bold');
    doc.setFontSize(20);
    doc.text('Счёт на оплату', MARGIN, 22);

    doc.setFont(FAMILY, 'normal');
    doc.setFontSize(9);
    doc.setTextColor(90, 105, 122);
    doc.text(subtitle, MARGIN, 28);

    doc.setFont(FAMILY, 'bold');
    doc.setFontSize(11);
    doc.setTextColor(20, 35, 52);
    doc.text(`Счёт № ${invoice.number}`, PAGE_W - MARGIN, 20, { align: 'right' });

    if (orderDate) {
      doc.setFont(FAMILY, 'normal');
      doc.setFontSize(8.8);
      doc.setTextColor(90, 105, 122);
      doc.text(`от ${orderDate}`, PAGE_W - MARGIN, 25.5, { align: 'right' });
    }

    doc.setDrawColor(30, 69, 111);
    doc.setLineWidth(0.5);
    doc.line(MARGIN, 32, PAGE_W - MARGIN, 32);
    doc.setLineWidth(0.2);
  }

  function drawTableHeader(doc, y) {
    const rowHeight = 8;
    doc.setFillColor(236, 243, 250);
    doc.rect(MARGIN, y, CONTENT_W, rowHeight, 'F');

    doc.setFont(FAMILY, 'bold');
    doc.setFontSize(8.1);
    doc.setTextColor(36, 52, 70);
    const baseY = y + 5.2;
    doc.text('№', COLUMNS.num.x + 2, baseY);
    doc.text('Товар', COLUMNS.name.x, baseY);
    doc.text('Кол-во', COLUMNS.qty.x + COLUMNS.qty.w, baseY, { align: 'right' });
    doc.text('Цена, руб.', COLUMNS.price.x + COLUMNS.price.w, baseY, { align: 'right' });
    doc.text('Сумма, руб.', COLUMNS.sum.x + COLUMNS.sum.w, baseY, { align: 'right' });
    return y + rowHeight;
  }

  function addPage(doc) {
    doc.addPage();
    return 20;
  }

  function ensureSpace(doc, y, needed) {
    if (y + needed > CONTENT_BOTTOM) {
      return addPage(doc);
    }
    return y;
  }

  function drawItemsTable(doc, order, y) {
    const items = order.items.filter(isMatchedItem);
    y = drawTableHeader(doc, y);

    items.forEach((item, index) => {
      const name = item.supplierName || item.clientName || '—';
      const nameLines = doc.splitTextToSize(name, COLUMNS.name.w - 2);
      const lineHeight = 8.2 * 0.3528 * 1.3;
      const rowHeight = Math.max(8.6, nameLines.length * lineHeight + 4.2);

      if (y + rowHeight > CONTENT_BOTTOM) {
        y = addPage(doc);
        y = drawTableHeader(doc, y);
      }

      doc.setFont(FAMILY, 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(28, 39, 52);

      const baseY = y + 5.2;
      doc.text(String(index + 1), COLUMNS.num.x + 4.5, baseY, { align: 'center' });
      let lineY = baseY;
      nameLines.forEach((line) => {
        doc.text(line, COLUMNS.name.x, lineY);
        lineY += lineHeight;
      });
      doc.text(`${item.quantity} ${item.unit || ''}`.trim(), COLUMNS.qty.x + COLUMNS.qty.w, baseY, { align: 'right' });
      doc.text(formatMoney(item.unitPriceKopecks), COLUMNS.price.x + COLUMNS.price.w, baseY, { align: 'right' });
      doc.text(formatMoney(item.lineTotalKopecks), COLUMNS.sum.x + COLUMNS.sum.w, baseY, { align: 'right' });

      doc.setDrawColor(228, 234, 241);
      doc.line(MARGIN, y + rowHeight, PAGE_W - MARGIN, y + rowHeight);
      y += rowHeight;
    });

    return y;
  }

  function drawPendingNotes(doc, order, y) {
    const pending = order.items.filter((item) => !isMatchedItem(item));
    const notes = [];

    if (pending.length === 0) {
      notes.push('Все позиции заявки включены в счёт.');
    } else {
      pending.forEach((item) => {
        notes.push(
          `Позиция ${item.id}: ${item.clientName || '—'}, ${item.quantity} ${item.unit || ''} — ожидает подбора, в счёт и итог не включена.`
        );
      });
    }

    y += 4;
    doc.setFontSize(8);
    const lineHeight = 8 * 0.3528 * 1.3;
    notes.forEach((note) => {
      doc.setFont(FAMILY, 'normal');
      const lines = doc.splitTextToSize(note, CONTENT_W);
      y = ensureSpace(doc, y, lines.length * lineHeight + 1);
      doc.setTextColor(100, 112, 126);
      lines.forEach((line) => {
        doc.text(line, MARGIN, y + 3);
        y += lineHeight;
      });
      y += 1;
    });

    return y;
  }

  function drawTotals(doc, order, state, invoice, y) {
    const items = order.items.filter(isMatchedItem);
    const totalKopecks = items.reduce((sum, item) => sum + item.lineTotalKopecks, 0);
    const matchedCount = items.length;
    const isPaid = state === 'paid';

    y = ensureSpace(doc, y, 34);
    y += 4;
    doc.setDrawColor(206, 219, 232);
    doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    y += 7;

    doc.setFont(FAMILY, 'normal');
    doc.setFontSize(8.4);
    doc.setTextColor(95, 110, 126);
    doc.text('НДС не облагается', MARGIN, y + 1);

    doc.setFont(FAMILY, 'bold');
    doc.setFontSize(9.6);
    doc.setTextColor(28, 39, 52);
    doc.text('Итого к оплате:', 138, y + 1, { align: 'right' });

    doc.setFontSize(14);
    doc.text(`${formatMoney(totalKopecks)} руб.`, PAGE_W - MARGIN, y + 1, { align: 'right' });

    y += 9;
    doc.setFont(FAMILY, 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(70, 84, 100);

    const mod10 = matchedCount % 10;
    const mod100 = matchedCount % 100;
    let positionWord = 'подобранных позиций';
    if (mod10 === 1 && mod100 !== 11) {
      positionWord = 'подобранная позиция';
    } else if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
      positionWord = 'подобранные позиции';
    }
    const includedText = matchedCount === 1
      ? 'В счёт включена 1 подобранная позиция.'
      : `В счёт включены ${matchedCount} ${positionWord}.`;
    const statusText = isPaid ? 'оплачено' : 'не оплачено';
    const purposeText = `Статус оплаты: ${statusText}. Назначение платежа: оплата счёта ${invoice.number} по заявке № ${order.number}.`;
    const footerLines = [
      includedText,
      'Сроки отгрузки по каждой позиции указаны в кабинете покупателя.',
      purposeText,
    ];

    footerLines.forEach((text) => {
      const lines = doc.splitTextToSize(text, CONTENT_W);
      const lineHeight = 8.2 * 0.3528 * 1.3;
      y = ensureSpace(doc, y, lines.length * lineHeight + 1);
      lines.forEach((line) => {
        doc.text(line, MARGIN, y + 3);
        y += lineHeight;
      });
      y += 1;
    });

    return y;
  }

  function drawFooters(doc, order) {
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page += 1) {
      doc.setPage(page);
      doc.setDrawColor(212, 222, 232);
      doc.line(MARGIN, FOOTER_Y, PAGE_W - MARGIN, FOOTER_Y);

      doc.setFont(FAMILY, 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(112, 124, 138);
      doc.text(`Счёт сформирован автоматически по заявке № ${order.number}`, MARGIN, FOOTER_Y + 4.5);
      doc.text(`Страница ${page} из ${pages}`, PAGE_W - MARGIN, FOOTER_Y + 4.5, { align: 'right' });
    }
  }

  function createInvoicePdf({ order, state, invoice }) {
    const jsPdfLib = window.jspdf && window.jspdf.jsPDF;
    if (!jsPdfLib) {
      throw new Error('Библиотека jsPDF не загружена');
    }
    if (!order || !invoice) {
      throw new Error('Нет данных заявки для счёта');
    }

    const doc = new jsPdfLib({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    registerFonts(doc);
    doc.setProperties({
      title: `Счёт ${invoice.number}`,
      subject: `Счёт по заявке № ${order.number}`,
      author: order.seller && order.seller.name ? order.seller.name : 'Кабинет покупателя',
      creator: 'Кабинет покупателя',
    });

    drawHeader(doc, order, invoice);

    const sellerLines = buildPartyLines(order.seller, 'seller');
    const buyerLines = buildPartyLines(order.payer, 'buyer');
    const gap = 4;
    const blockWidth = (CONTENT_W - gap) / 2;
    const blockHeight = Math.max(
      measurePartyBlock(doc, blockWidth, sellerLines),
      measurePartyBlock(doc, blockWidth, buyerLines)
    );
    const partyTop = 37;
    drawPartyBlock(doc, MARGIN, partyTop, blockWidth, blockHeight, 'Поставщик (продавец и получатель платежа)', sellerLines);
    drawPartyBlock(doc, MARGIN + blockWidth + gap, partyTop, blockWidth, blockHeight, 'Покупатель (плательщик)', buyerLines);

    let y = partyTop + blockHeight + 7;
    y = drawItemsTable(doc, order, y);
    y = drawPendingNotes(doc, order, y);
    drawTotals(doc, order, state, invoice, y);
    drawFooters(doc, order);
    return doc;
  }

  function openInvoicePdf(options) {
    const doc = createInvoicePdf(options);
    const filename = `invoice-DEMO-${options.order.number}.pdf`;
    const blob = doc.output('blob');
    const file = new File([blob], filename, { type: 'application/pdf' });
    const url = URL.createObjectURL(file);

    const win = window.open('', '_blank');
    if (!win) {
      URL.revokeObjectURL(url);
      return { opened: false, filename };
    }
    win.opener = null;
    win.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { opened: true, filename };
  }

  window.InvoicePdf = {
    create: createInvoicePdf,
    open: openInvoicePdf,
  };
})();
