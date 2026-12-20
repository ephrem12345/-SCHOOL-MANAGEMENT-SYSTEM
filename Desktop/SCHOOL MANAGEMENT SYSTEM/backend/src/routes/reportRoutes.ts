import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { formatAddisAbabaTimestamp, formatEtbCurrency } from '../utils/ethiopianCalendar.js';
import { resolveRequestLang } from '../utils/errorLocalization.js';
import { configureEthiopicPdfDocument, getPdfLabels } from '../utils/pdfLocalization.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

export function createReportRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  async function buildReportDataset(db: DbClient, schoolId: string, category: string) {
    const [school, grades, depts, finance, exams, studentsSummary] = await Promise.all([
      db.query<{ name: string; current_academic_year: string; current_term: string }>(
        `SELECT name, current_academic_year, current_term FROM schools WHERE id = $1`,
        [schoolId]
      ),
      db.query(
        `SELECT name, stream, avg_score, target_pass_rate FROM grades WHERE school_id = $1 ORDER BY level ASC`,
        [schoolId]
      ),
      db.query(
        `SELECT code, name, head_name, staff_count, performance_score, budget_allocated_etb, budget_utilized_etb
         FROM departments WHERE school_id = $1 ORDER BY name ASC`,
        [schoolId]
      ),
      db.query(
        `SELECT budget_code, category, subcategory, allocated_etb, utilized_etb, committed_etb
         FROM financial_accounts WHERE school_id = $1 ORDER BY budget_code ASC`,
        [schoolId]
      ),
      db.query(
        `SELECT title, exam_type, ethiopian_date, status, marks_submitted_pct, pass_rate, avg_score
         FROM examinations WHERE school_id = $1 ORDER BY scheduled_date ASC`,
        [schoolId]
      ),
      db.query(
        `SELECT enrollment_status, COUNT(*)::int AS count, ROUND(AVG(gpa_avg), 2) AS avg_gpa, ROUND(AVG(attendance_rate), 2) AS avg_att
         FROM students WHERE school_id = $1 GROUP BY enrollment_status`,
        [schoolId]
      ),
    ]);

    return {
      generatedAt: formatAddisAbabaTimestamp(new Date()),
      category,
      school: school.rows[0],
      grades: grades.rows,
      departments: depts.rows,
      finance: finance.rows,
      examinations: exams.rows,
      studentBreakdown: studentsSummary.rows,
    };
  }

  router.get('/summary', requirePermission('reports.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const period = typeof req.query.period === 'string' ? req.query.period.toUpperCase() : 'TERM';
      const category = typeof req.query.category === 'string' ? req.query.category.toUpperCase() : 'SCHOOL_PERFORMANCE';
      const data = await buildReportDataset(db, req.auth!.schoolId, category);
      res.json({ period, ...data });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/export',
    requirePermission('reports.export_authorized', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const format = String(req.query.format ?? 'pdf').toLowerCase();
        const category = String(req.query.category ?? 'SCHOOL_PERFORMANCE').toUpperCase();
        const db = await dbProvider();
        const reqLang = resolveRequestLang(req);
        const pdfLabels = getPdfLabels(reqLang);
        const data = await buildReportDataset(db, req.auth!.schoolId, category);
        const tsLocalized = formatAddisAbabaTimestamp(new Date(), reqLang);
        const meta = getClientMeta(req);

        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'AUTHORIZED_REPORT_EXPORTED',
          resourceType: 'reports',
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { format, category },
        });
        await recordSecurityEvent(db, {
          schoolId: req.auth!.schoolId,
          eventCode: 'AUTHORIZED_REPORT_EXPORTED',
          category: 'DATA_PROTECTION',
          severity: 'INFORMATIONAL',
          detectionSource: 'REPORT_EXPORT_GATE',
          actorUserId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          targetResource: `${category}.${format}`,
          targetDomain: 'REPORTS',
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 200,
          userAgent: meta.userAgent,
          summary: `Authorized report export (${category}, ${format.toUpperCase()}) by ${req.auth!.username}.`,
        });

        if (format === 'xlsx') {
          const wb = new ExcelJS.Workbook();
          wb.creator = 'AMHSMS Director Portal';
          wb.created = new Date();

          const deptSheet = wb.addWorksheet('Departments');
          deptSheet.columns = [
            { header: 'Code', key: 'code', width: 20 },
            { header: 'Department', key: 'name', width: 28 },
            { header: 'Head', key: 'head_name', width: 26 },
            { header: 'Staff', key: 'staff_count', width: 10 },
            { header: 'Perf Score', key: 'performance_score', width: 14 },
            { header: 'Budget (ETB)', key: 'budget_allocated_etb', width: 18 },
            { header: 'Utilized (ETB)', key: 'budget_utilized_etb', width: 18 },
          ];
          deptSheet.addRows(data.departments);

          const finSheet = wb.addWorksheet('Finance Summary');
          finSheet.columns = [
            { header: 'Budget Code', key: 'budget_code', width: 16 },
            { header: 'Category', key: 'category', width: 16 },
            { header: 'Subcategory', key: 'subcategory', width: 38 },
            { header: 'Allocated (ETB)', key: 'allocated_etb', width: 18 },
            { header: 'Utilized (ETB)', key: 'utilized_etb', width: 18 },
          ];
          finSheet.addRows(data.finance);

          const gradeSheet = wb.addWorksheet('Academic Performance');
          gradeSheet.columns = [
            { header: 'Grade', key: 'name', width: 22 },
            { header: 'Stream', key: 'stream', width: 20 },
            { header: 'Avg Score', key: 'avg_score', width: 14 },
            { header: 'Target Pass %', key: 'target_pass_rate', width: 16 },
          ];
          gradeSheet.addRows(data.grades);

          const buffer = await wb.xlsx.writeBuffer();
          res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          );
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="AMHSMS_${category}_Report.xlsx"`
          );
          res.send(Buffer.from(buffer));
          return;
        }

        // PDF Export
        const doc = new PDFDocument({ margin: 48, size: 'A4' });
        configureEthiopicPdfDocument(doc);
        const chunks: Buffer[] = [];
        doc.on('data', (chunk: Buffer) => chunks.push(chunk));
        doc.on('end', () => {
          const pdfBuffer = Buffer.concat(chunks);
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="AMHSMS_${category}_Report.pdf"`
          );
          res.send(pdfBuffer);
        });

        doc.fontSize(17).text(reqLang === 'en' ? (data.school?.name ?? pdfLabels.schoolTitle) : pdfLabels.schoolTitle);
        doc.fontSize(12).text(`${pdfLabels.execReportPrefix}: ${category}`);
        doc
          .fontSize(10)
          .text(
            `${pdfLabels.academicYear}: ${data.school?.current_academic_year ?? ''} | ${pdfLabels.term}: ${data.school?.current_term ?? ''}`
          );
        doc.text(
          `${pdfLabels.generatedLabel}: ${tsLocalized.ethiopian} (${tsLocalized.gregorian}) - ${tsLocalized.timeAddis}`
        );
        doc.text(`${pdfLabels.authorizedBy}: ${req.auth!.fullName} (${req.auth!.roleName})`);
        doc.moveDown();

        doc.fontSize(13).text(pdfLabels.gradePerfSection, { underline: true });
        for (const g of data.grades as Array<{ name: string; stream: string; avg_score: string; target_pass_rate: string }>) {
          doc
            .fontSize(10)
            .text(`- ${g.name} (${g.stream}): ${g.avg_score}% | ${g.target_pass_rate}%`);
        }
        doc.moveDown();

        doc.fontSize(13).text(pdfLabels.deptPerfSection, { underline: true });
        for (const d of data.departments as Array<{ name: string; head_name: string; performance_score: string; budget_utilized_etb: string; budget_allocated_etb: string }>) {
          doc
            .fontSize(10)
            .text(
              `- ${d.name} (${d.head_name}): ${d.performance_score}% | ${formatEtbCurrency(d.budget_utilized_etb, reqLang)} / ${formatEtbCurrency(d.budget_allocated_etb, reqLang)}`
            );
        }

        doc.end();
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
