const { prisma } = require("../config/prisma");

// Mapping rules (simplified for now, ideally fetched from a configurable collection)
const getNextStandard = (currentStandard) => {
  const mapping = {
    "1st Standard": "2nd Standard",
    "2nd Standard": "3rd Standard",
    "3rd Standard": "4th Standard",
    "4th Standard": "5th Standard",
    "5th Standard": "6th Standard",
    "6th Standard": "7th Standard",
    "7th Standard": "8th Standard",
    "8th Standard": "9th Standard",
    "9th Standard": "10th Standard",
    "10th Standard": "Graduated",
  };
  return mapping[currentStandard];
};

// @desc    Preview Promotion
// @route   POST /api/promotions/preview
// @access  Private (Principal only)
const previewPromotion = async (req, res) => {
  try {
    const { sourceAcademicYearId } = req.body;

    // Find all active enrollments for source year
    const sourceEnrollments = await prisma.enrollment.findMany({
      where: { academicYearId: sourceAcademicYearId, status: "active" },
      include: {
        student: true,
        class: true,
      },
    });

    const previewResults = [];
    const classesCache = await prisma.class.findMany();

    for (const enr of sourceEnrollments) {
      const student = enr.student;
      const currentClass = enr.class;

      if (!currentClass || !student) continue;

      const nextStandardName = getNextStandard(currentClass.standard);

      let action = "promote";
      let toClassId = null;
      let errorDetails = null;

      if (!nextStandardName) {
        action = "exclude";
        errorDetails = "No next standard mapping found";
      } else if (nextStandardName === "Graduated") {
        action = "graduate";
      } else {
        // Try to map to the same section in the next standard
        const destClass = classesCache.find(
          (c) => c.standard === nextStandardName && c.section === currentClass.section
        );
        if (destClass) {
          toClassId = destClass.id;
        } else {
          errorDetails = `Destination class ${nextStandardName} - ${currentClass.section} not found`;
        }
      }

      previewResults.push({
        studentId: student.id,
        studentName: student.name,
        email: student.email,
        fromClassId: currentClass.id,
        fromClassName: currentClass.className,
        toClassId,
        toClassName: toClassId ? classesCache.find((c) => c.id === toClassId)?.className : null,
        action,
        errorDetails,
      });
    }

    res.json({ success: true, data: previewResults });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Confirm Promotion
// @route   POST /api/promotions/confirm
// @access  Private (Principal only)
const confirmPromotion = async (req, res) => {
  try {
    const { sourceAcademicYearId, destinationAcademicYearId, previewData } = req.body;

    const batch = await prisma.promotionBatch.create({
      data: {
        sourceAcademicYearId,
        destinationAcademicYearId,
        initiatedBy: req.user.id,
        status: "processing",
        results: [],
      },
    });

    const results = [];
    let totalPromoted = 0;
    let totalGraduated = 0;
    let totalRepeating = 0;
    let totalTransferred = 0;
    let totalExcluded = 0;
    let totalErrors = 0;

    for (const item of previewData) {
      try {
        const existingEnrollment = await prisma.enrollment.findFirst({
          where: { studentId: item.studentId, academicYearId: destinationAcademicYearId },
        });
        if (existingEnrollment) {
          throw new Error("Student already enrolled in destination academic year");
        }

        // Handle graduation
        if (item.action === "graduate") {
          // Update old enrollment
          await prisma.enrollment.updateMany({
            where: { studentId: item.studentId, academicYearId: sourceAcademicYearId },
            data: { status: "graduated" },
          });
          totalGraduated++;
          results.push({
            studentId: item.studentId,
            action: item.action,
            fromClassId: item.fromClassId,
            status: "success",
          });
          continue;
        }

        if (item.action === "exclude" || item.action === "transfer") {
          if (item.action === "transfer") totalTransferred++;
          if (item.action === "exclude") totalExcluded++;
          results.push({
            studentId: item.studentId,
            action: item.action,
            fromClassId: item.fromClassId,
            status: "success",
          });
          continue;
        }

        // Normal promotion or repeating
        const sourceEnr = await prisma.enrollment.findFirst({
          where: { studentId: item.studentId, academicYearId: sourceAcademicYearId },
        });

        await prisma.enrollment.create({
          data: {
            studentId: item.studentId,
            academicYearId: destinationAcademicYearId,
            classId: item.toClassId,
            status: "active",
            type: item.action === "repeat" ? "repeating" : "promoted",
            previousEnrollmentId: sourceEnr ? sourceEnr.id : null,
            promotionDate: new Date(),
          },
        });

        if (item.action === "promote") totalPromoted++;
        if (item.action === "repeat") totalRepeating++;

        results.push({
          studentId: item.studentId,
          action: item.action,
          fromClassId: item.fromClassId,
          toClassId: item.toClassId,
          status: "success",
        });
      } catch (err) {
        totalErrors++;
        results.push({
          studentId: item.studentId,
          action: item.action,
          fromClassId: item.fromClassId,
          toClassId: item.toClassId,
          status: "error",
          errorDetails: err.message,
        });
      }
    }

    const summary = {
      totalProcessed: previewData.length,
      totalPromoted,
      totalGraduated,
      totalRepeating,
      totalTransferred,
      totalExcluded,
      totalErrors,
    };

    const updatedBatch = await prisma.promotionBatch.update({
      where: { id: batch.id },
      data: {
        results,
        summary,
        status: "completed",
        completedAt: new Date(),
      },
    });

    res.json({ success: true, message: "Promotion batch processed", data: updatedBatch });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Promotion History
// @route   GET /api/promotions/history
// @access  Private (Principal only)
const getPromotionHistory = async (req, res) => {
  try {
    const rawHistory = await prisma.promotionBatch.findMany({
      include: {
        sourceAcademicYear: { select: { id: true, name: true } },
        destinationAcademicYear: { select: { id: true, name: true } },
        initiator: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const history = rawHistory.map(({ sourceAcademicYear, destinationAcademicYear, initiator, ...b }) => ({
      ...b,
      sourceAcademicYearId: sourceAcademicYear || b.sourceAcademicYearId,
      destinationAcademicYearId: destinationAcademicYear || b.destinationAcademicYearId,
      initiatedBy: initiator || b.initiatedBy,
    }));

    res.json({ success: true, data: history });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  previewPromotion,
  confirmPromotion,
  getPromotionHistory,
};
