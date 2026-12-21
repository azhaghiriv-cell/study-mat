const { prisma } = require("../config/prisma");
const { getIo } = require("../utils/socket");

// @desc    Create a new Todo / Assignment
// @route   POST /api/todos
// @access  Private
const createTodo = async (req, res) => {
  try {
    const {
      title,
      description,
      priority,
      assignedAt,
      dueDate,
      attachment,
      taskType, // PRINCIPAL_TO_TEACHER, TEACHER_TO_STUDENT, STUDENT_PERSONAL
      assignees, // Array of User IDs
      classId,
      subjectId
    } = req.body;

    const todoData = {
      title,
      description,
      taskType,
      createdBy: req.user.id,
      priority: priority || "Medium",
      assignedAt: assignedAt ? new Date(assignedAt) : new Date(),
      dueDate: dueDate ? new Date(dueDate) : null,
      attachment: attachment || null,
      classId: classId || null,
      subjectId: subjectId || null,
      assignments: []
    };

    // Role-based validation and assignment creation
    if (taskType === "PRINCIPAL_TO_TEACHER") {
      if (req.user.role !== "principal") {
        return res.status(403).json({ success: false, message: "Only principals can assign to teachers" });
      }
      if (assignees && assignees.length > 0) {
        todoData.assignments = assignees.map(id => ({ assignee: id, status: "Pending" }));
      }
    } else if (taskType === "TEACHER_TO_STUDENT") {
      if (req.user.role !== "teacher") {
        return res.status(403).json({ success: false, message: "Only teachers can assign to students" });
      }
      if (!classId) {
        return res.status(400).json({ success: false, message: "Class is required for student assignments" });
      }

      // Verify the teacher has access to this class
      const cls = await prisma.class.findUnique({
        where: { id: classId },
        include: { students: { select: { id: true } } }
      });
      if (!cls) {
        return res.status(404).json({ success: false, message: "Class not found" });
      }

      let targetStudents = assignees || [];
      if (targetStudents.length === 0 && cls.students) {
        // Assign to all students in the class
        targetStudents = cls.students.map(s => s.id);
      }

      todoData.assignments = targetStudents.map(id => ({ assignee: id, status: "Pending" }));
    } else if (taskType === "STUDENT_PERSONAL") {
      if (req.user.role !== "student") {
        return res.status(403).json({ success: false, message: "Only students can create personal todos" });
      }
      // Add a self-assignment so status tracking is unified
      todoData.assignments = [{ assignee: req.user.id, status: "Pending" }];
    } else {
      return res.status(400).json({ success: false, message: "Invalid taskType" });
    }

    const todo = await prisma.todo.create({ data: todoData });

    try {
      const io = getIo();
      if (todoData.assignments.length > 0) {
        todoData.assignments.forEach(a => {
          io.to(`user:${a.assignee}`).emit("new_todo", { message: `New task assigned: ${title}`, todo });
        });
      }
    } catch (e) {
      console.log("Socket error", e);
    }

    res.status(201).json({ success: true, data: todo });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Todos assigned to me (or my personal)
// @route   GET /api/todos/my
// @access  Private
const getMyTodos = async (req, res) => {
  try {
    const userId = req.user.id;

    const allTodos = await prisma.todo.findMany({
      include: {
        creator: { select: { id: true, name: true, role: true } },
        class: { select: { id: true, className: true, section: true } },
        subject: { select: { id: true, name: true } }
      },
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }]
    });

    // Find todos where this user is an assignee and hide other students' assignments for privacy
    const formattedTodos = [];
    for (const todo of allTodos) {
      const assignments = Array.isArray(todo.assignments) ? todo.assignments : [];
      const myAssignment = assignments.find(a => String(a.assignee) === String(userId));
      if (!myAssignment) continue;

      const { assignments: _hidden, creator, class: cls, subject, ...rest } = todo;
      formattedTodos.push({
        ...rest,
        createdBy: creator,
        classId: cls,
        subjectId: subject,
        myAssignment
      });
    }

    res.json({ success: true, data: formattedTodos });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Todos created by me (to track progress)
// @route   GET /api/todos/created
// @access  Private
const getCreatedTodos = async (req, res) => {
  try {
    const todos = await prisma.todo.findMany({
      where: { createdBy: req.user.id },
      include: {
        class: { select: { id: true, className: true, section: true } },
        subject: { select: { id: true, name: true } }
      },
      orderBy: { createdAt: "desc" }
    });

    // Collect all assignee IDs to populate name & email
    const assigneeIds = new Set();
    todos.forEach(t => {
      if (Array.isArray(t.assignments)) {
        t.assignments.forEach(a => {
          if (a.assignee) assigneeIds.add(String(a.assignee));
        });
      }
    });

    const userMap = {};
    if (assigneeIds.size > 0) {
      const users = await prisma.user.findMany({
        where: { id: { in: Array.from(assigneeIds) } },
        select: { id: true, name: true, email: true }
      });
      users.forEach(u => { userMap[u.id] = u; });
    }

    const formatted = todos.map(t => {
      const { class: cls, subject, ...rest } = t;
      const populatedAssignments = Array.isArray(t.assignments)
        ? t.assignments.map(a => ({
            ...a,
            assignee: userMap[String(a.assignee)] || a.assignee
          }))
        : [];
      return {
        ...rest,
        classId: cls,
        subjectId: subject,
        assignments: populatedAssignments
      };
    });

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update my assignment status
// @route   PATCH /api/todos/:id/status
// @access  Private
const updateTodoStatus = async (req, res) => {
  try {
    const { status, completionRemarks, submissionAttachment } = req.body;
    const userId = req.user.id;

    const todo = await prisma.todo.findUnique({ where: { id: req.params.id } });
    if (!todo) {
      return res.status(404).json({ success: false, message: "Todo not found" });
    }

    const assignments = Array.isArray(todo.assignments) ? [...todo.assignments] : [];
    const assignmentIndex = assignments.findIndex(a => String(a.assignee) === String(userId));
    if (assignmentIndex === -1) {
      return res.status(403).json({ success: false, message: "You are not assigned to this task" });
    }

    const updatedAssignment = {
      ...assignments[assignmentIndex],
      status,
      completionRemarks: completionRemarks || assignments[assignmentIndex].completionRemarks,
      submissionAttachment: submissionAttachment || assignments[assignmentIndex].submissionAttachment,
      completedAt: status === "Completed" ? new Date().toISOString() : null
    };
    assignments[assignmentIndex] = updatedAssignment;

    await prisma.todo.update({
      where: { id: todo.id },
      data: { assignments }
    });

    try {
      const io = getIo();
      io.to(`user:${todo.createdBy}`).emit("todo_status_updated", {
        message: `${req.user.name} updated task status to ${status}`,
        todoId: todo.id,
        userId: req.user.id,
        status
      });
    } catch (e) {
      console.log("Socket error", e);
    }

    res.json({ success: true, message: "Status updated", data: updatedAssignment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update Todo details (creator only)
// @route   PUT /api/todos/:id
// @access  Private
const updateTodo = async (req, res) => {
  try {
    const { title, description, priority, dueDate, attachment } = req.body;

    const todo = await prisma.todo.findUnique({ where: { id: req.params.id } });
    if (!todo) return res.status(404).json({ success: false, message: "Todo not found" });

    if (String(todo.createdBy) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: "Not authorized to update this task" });
    }

    const updateData = {};
    if (title) updateData.title = title;
    if (description !== undefined) updateData.description = description;
    if (priority) updateData.priority = priority;
    if (dueDate !== undefined) updateData.dueDate = dueDate ? new Date(dueDate) : null;
    if (attachment !== undefined) updateData.attachment = attachment;

    const updated = await prisma.todo.update({
      where: { id: todo.id },
      data: updateData
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete a Todo
// @route   DELETE /api/todos/:id
// @access  Private
const deleteTodo = async (req, res) => {
  try {
    const todo = await prisma.todo.findUnique({ where: { id: req.params.id } });
    if (!todo) return res.status(404).json({ success: false, message: "Todo not found" });

    if (String(todo.createdBy) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: "Not authorized to delete this task" });
    }

    await prisma.todo.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Todo deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createTodo,
  getMyTodos,
  getCreatedTodos,
  updateTodoStatus,
  updateTodo,
  deleteTodo
};
