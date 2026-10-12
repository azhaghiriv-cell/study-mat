import React, { useState, useEffect, useMemo } from 'react';
import Layout from '../components/layout/Layout';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { 
  Search, 
  Plus, 
  User, 
  Phone, 
  Mail, 
  GraduationCap, 
  Edit2, 
  Trash2, 
  X, 
  MessageCircle, 
  PhoneCall, 
  Copy, 
  Users, 
  Sparkles,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';

const PrincipalParents = () => {
  const [parents, setParents] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  
  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [editParentId, setEditParentId] = useState(null);
  const [modalStudentSearch, setModalStudentSearch] = useState('');
  const [formData, setFormData] = useState({
    name: '',
    mobileNumber: '',
    email: '',
    password: '',
    childrenIds: []
  });

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [parentsRes, studentsRes] = await Promise.all([
        api.get('/parents'),
        api.get('/users/students')
      ]);
      setParents(parentsRes.data.data || []);
      setStudents(studentsRes.data.data || []);
    } catch (err) {
      toast.error('Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleStudentToggle = (studentId) => {
    setFormData(prev => {
      const isSelected = prev.childrenIds.includes(studentId);
      if (isSelected) {
        return { ...prev, childrenIds: prev.childrenIds.filter(id => id !== studentId) };
      } else {
        return { ...prev, childrenIds: [...prev.childrenIds, studentId] };
      }
    });
  };

  const handleEdit = (parent) => {
    setFormData({
      name: parent.name,
      mobileNumber: parent.mobileNumber || parent.phone || '',
      email: parent.email || '',
      password: '', // Leave empty for edit
      childrenIds: parent.children ? parent.children.map(c => (typeof c === 'object' && c._id ? c._id : c)) : []
    });
    setEditParentId(parent._id);
    setModalStudentSearch('');
    setShowModal(true);
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Are you sure you want to delete this parent account?")) return;
    try {
      await api.delete(`/parents/${id}`);
      toast.success('Parent account deleted successfully');
      fetchData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete parent');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.name.trim()) {
      toast.error('Parent Name is required');
      return;
    }
    if (!formData.mobileNumber.trim()) {
      toast.error('Mobile Number is required');
      return;
    }
    if (!editParentId && !formData.password.trim()) {
      toast.error('Password is required');
      return;
    }
    if (!formData.childrenIds || formData.childrenIds.length === 0) {
      toast.error('Please link at least one student to this parent account');
      return;
    }

    try {
      let response;
      if (editParentId) {
        response = await api.put(`/parents/${editParentId}`, formData);
        toast.success(response.data?.message || 'Parent account updated successfully');
      } else {
        response = await api.post('/parents', formData);
        toast.success(response.data?.message || 'Parent account created successfully');
      }
      setShowModal(false);
      setFormData({ name: '', mobileNumber: '', email: '', password: '', childrenIds: [] });
      setEditParentId(null);
      setModalStudentSearch('');
      fetchData();
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to ${editParentId ? 'update' : 'create'} parent account`);
    }
  };

  const openNewModal = () => {
    setFormData({ name: '', mobileNumber: '', email: '', password: '', childrenIds: [] });
    setEditParentId(null);
    setModalStudentSearch('');
    setShowModal(true);
  };

  const handleCopyPhone = (phone) => {
    if (!phone) return;
    navigator.clipboard.writeText(phone);
    toast.success('Phone number copied!');
  };

  // Helper to resolve detailed child info
  const getChildDetails = (childRef) => {
    if (!childRef) return null;
    const childId = (typeof childRef === 'object' && childRef._id) ? childRef._id.toString() : childRef.toString();
    const studentMatch = students.find(s => s._id?.toString() === childId);

    return {
      _id: childId,
      name: (typeof childRef === 'object' && childRef.name) || studentMatch?.name || 'Student',
      studentId: (typeof childRef === 'object' && childRef.studentId) || studentMatch?.studentId || studentMatch?.rollNumber || '',
      grNumber: (typeof childRef === 'object' && childRef.grNumber) || studentMatch?.grNumber || '',
      email: (typeof childRef === 'object' && childRef.email) || studentMatch?.email || '',
      phone: studentMatch?.mobileNumber || studentMatch?.phone || ''
    };
  };

  const query = searchQuery.trim().toLowerCase();

  // Filter parents by student name or roll number (studentId / grNumber), or parent info
  const filteredParents = useMemo(() => {
    if (!query) {
      return showAll ? parents : [];
    }

    return parents.filter(parent => {
      const parentChildren = (parent.children || []).map(getChildDetails).filter(Boolean);

      // 1. Primary: Match Student Name or Roll Number (studentId / grNumber)
      const matchesChild = parentChildren.some(child => {
        const nameMatch = child.name && child.name.toLowerCase().includes(query);
        const rollMatch = child.studentId && child.studentId.toLowerCase().includes(query);
        const grMatch = child.grNumber && child.grNumber.toLowerCase().includes(query);
        return nameMatch || rollMatch || grMatch;
      });

      if (matchesChild) return true;

      // 2. Also match Parent Name, Mobile, Email
      const parentNameMatch = parent.name && parent.name.toLowerCase().includes(query);
      const parentPhoneMatch = (parent.mobileNumber || parent.phone || '').toLowerCase().includes(query);
      const parentEmailMatch = parent.email && parent.email.toLowerCase().includes(query);

      return parentNameMatch || parentPhoneMatch || parentEmailMatch;
    });
  }, [parents, students, query, showAll]);

  // Check if a child matches the current search query
  const isChildMatched = (child) => {
    if (!query) return false;
    const nameMatch = child.name && child.name.toLowerCase().includes(query);
    const rollMatch = child.studentId && child.studentId.toLowerCase().includes(query);
    const grMatch = child.grNumber && child.grNumber.toLowerCase().includes(query);
    return nameMatch || rollMatch || grMatch;
  };

  return (
    <Layout>
      <div className="space-y-6 max-w-7xl mx-auto pb-12">
        {/* Header Banner */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <div>
            <h1 className="text-2xl font-bold text-gray-800">Manage Parents</h1>
            <p className="text-sm text-gray-500 mt-1">
              Search by student name or roll number to find parent contact details
            </p>
          </div>
          <button 
            onClick={openNewModal}
            className="w-full sm:w-auto px-5 py-2.5 bg-green-600 hover:bg-green-700 text-white rounded-xl transition shadow-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus size={18} />
            <span>+ New Parent</span>
          </button>
        </div>

        {/* Search Box Section */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 space-y-4">
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-gray-400">
                <Search size={20} className={query ? "text-green-600" : "text-gray-400"} />
              </div>
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by student name or roll number / ID (e.g., Athi, STD001)..."
                className="w-full pl-11 pr-10 py-3.5 bg-gray-50 hover:bg-gray-50/80 focus:bg-white border border-gray-200 focus:border-green-500 rounded-xl text-gray-800 placeholder-gray-400 text-sm focus:ring-4 focus:ring-green-500/10 outline-none transition"
              />
              {searchQuery && (
                <button 
                  onClick={() => setSearchQuery('')}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-gray-600 cursor-pointer"
                  title="Clear search"
                >
                  <X size={18} />
                </button>
              )}
            </div>

            {/* Toggle show all parents */}
            <div className="flex items-center gap-2 shrink-0">
              <button 
                onClick={() => {
                  setShowAll(prev => !prev);
                  if (!showAll && !searchQuery) {
                    // showing all
                  }
                }}
                className={`px-4 py-3.5 rounded-xl border text-sm font-medium transition flex items-center gap-2 cursor-pointer ${
                  showAll 
                    ? 'bg-green-50 border-green-300 text-green-700' 
                    : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                <Users size={16} />
                <span>{showAll ? 'Showing All Parents' : `View All Parents (${parents.length})`}</span>
              </button>
            </div>
          </div>

          {/* Quick suggestions / Recent students (when search is empty) */}
          {!searchQuery && students.length > 0 && (
            <div className="pt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
              <span className="font-medium text-gray-600 flex items-center gap-1">
                <Sparkles size={13} className="text-amber-500" />
                Quick Student Search:
              </span>
              {students.slice(0, 7).map(st => (
                <button
                  key={st._id}
                  onClick={() => {
                    setSearchQuery(st.name);
                    setShowAll(false);
                  }}
                  className="px-2.5 py-1 bg-gray-100 hover:bg-green-100 hover:text-green-800 text-gray-700 rounded-lg transition border border-gray-200 hover:border-green-300 cursor-pointer"
                >
                  {st.name} {st.studentId ? `(${st.studentId})` : ''}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Content Area */}
        {loading ? (
          <div className="bg-white rounded-2xl p-12 text-center shadow-sm border border-gray-100">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-4 border-green-600 border-t-transparent"></div>
            <p className="mt-3 text-sm text-gray-500 font-medium">Loading parent and student records...</p>
          </div>
        ) : !searchQuery && !showAll ? (
          /* Empty Search Prompt State */
          <div className="bg-white rounded-2xl p-10 md:p-14 text-center shadow-sm border border-gray-100 flex flex-col items-center">
            <div className="w-16 h-16 bg-green-50 text-green-600 rounded-2xl flex items-center justify-center mb-4 border border-green-100 shadow-xs">
              <GraduationCap size={32} />
            </div>
            <h3 className="text-xl font-bold text-gray-800 mb-2">Find Parent by Student</h3>
            <p className="text-sm text-gray-500 max-w-md mx-auto mb-6">
              Enter a student's name or roll number in the search box above to instantly look up their linked parent account and contact information.
            </p>

            <div className="flex flex-wrap justify-center gap-3">
              <button 
                onClick={() => setShowAll(true)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-sm font-medium transition cursor-pointer flex items-center gap-2"
              >
                <Users size={16} />
                Browse All Parents ({parents.length})
              </button>
              <button 
                onClick={openNewModal}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-medium transition cursor-pointer flex items-center gap-2"
              >
                <Plus size={16} />
                Add New Parent Account
              </button>
            </div>
          </div>
        ) : filteredParents.length === 0 ? (
          /* No Results Found */
          <div className="bg-white rounded-2xl p-12 text-center shadow-sm border border-gray-100 flex flex-col items-center">
            <div className="w-16 h-16 bg-amber-50 text-amber-500 rounded-2xl flex items-center justify-center mb-4 border border-amber-100">
              <AlertCircle size={32} />
            </div>
            <h3 className="text-lg font-bold text-gray-800 mb-1">
              No Parents Found {searchQuery && `matching "${searchQuery}"`}
            </h3>
            <p className="text-sm text-gray-500 max-w-md mx-auto mb-6">
              No parent accounts are currently linked to a student matching this name or roll number.
            </p>
            <div className="flex items-center gap-3">
              {searchQuery && (
                <button 
                  onClick={() => setSearchQuery('')}
                  className="px-4 py-2 border border-gray-200 hover:bg-gray-50 text-gray-700 rounded-xl text-sm font-medium transition cursor-pointer"
                >
                  Clear Search
                </button>
              )}
              <button 
                onClick={openNewModal}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-medium transition cursor-pointer flex items-center gap-2"
              >
                <Plus size={16} />
                Create New Parent
              </button>
            </div>
          </div>
        ) : (
          /* Results Grid */
          <div className="space-y-4">
            <div className="flex justify-between items-center px-1">
              <p className="text-sm font-semibold text-gray-700">
                {query ? (
                  <span>
                    Found <span className="text-green-600 font-bold">{filteredParents.length}</span> parent account{filteredParents.length > 1 ? 's' : ''} matching &ldquo;{searchQuery}&rdquo;
                  </span>
                ) : (
                  <span>Showing all {filteredParents.length} parent accounts</span>
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredParents.map((parent) => {
                const parentChildren = (parent.children || []).map(getChildDetails).filter(Boolean);
                const rawPhone = parent.mobileNumber || parent.phone || '';
                const cleanPhone = rawPhone.replace(/[^0-9]/g, '');
                const waUrl = cleanPhone 
                  ? `https://wa.me/${cleanPhone.length === 10 ? '91' + cleanPhone : cleanPhone}` 
                  : null;

                return (
                  <div 
                    key={parent._id}
                    className="bg-white rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-all duration-200 flex flex-col justify-between overflow-hidden group"
                  >
                    {/* Card Header */}
                    <div className="p-5 pb-4 border-b border-gray-50">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-green-500 to-emerald-600 text-white font-bold text-lg flex items-center justify-center shadow-xs">
                            {parent.name?.charAt(0)?.toUpperCase() || 'P'}
                          </div>
                          <div>
                            <h3 className="font-bold text-gray-900 text-base group-hover:text-green-700 transition">
                              {parent.name}
                            </h3>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-green-50 text-green-700 border border-green-200">
                              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                              Active Parent
                            </span>
                          </div>
                        </div>

                        {/* Top Action Menu */}
                        <div className="flex items-center gap-1">
                          <button 
                            onClick={() => handleEdit(parent)} 
                            className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            title="Edit Parent"
                          >
                            <Edit2 size={16} />
                          </button>
                          <button 
                            onClick={() => handleDelete(parent._id)} 
                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                            title="Delete Parent"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Card Body: Contact Info */}
                    <div className="p-5 py-4 space-y-3 text-sm">
                      <div className="flex items-center justify-between text-gray-700">
                        <div className="flex items-center gap-2 text-gray-600 truncate">
                          <Phone size={15} className="text-gray-400 shrink-0" />
                          <span className="font-mono font-medium text-gray-800">
                            {rawPhone || <span className="text-gray-400 italic font-sans text-xs">No number</span>}
                          </span>
                        </div>
                        {rawPhone && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => handleCopyPhone(rawPhone)}
                              className="p-1 text-gray-400 hover:text-gray-600 rounded transition cursor-pointer"
                              title="Copy number"
                            >
                              <Copy size={14} />
                            </button>
                            <a
                              href={`tel:${rawPhone}`}
                              className="p-1 text-green-600 hover:bg-green-50 rounded transition"
                              title="Call"
                            >
                              <PhoneCall size={14} />
                            </a>
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1 text-emerald-600 hover:bg-emerald-50 rounded transition"
                                title="WhatsApp"
                              >
                                <MessageCircle size={14} />
                              </a>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-gray-600 truncate">
                        <Mail size={15} className="text-gray-400 shrink-0" />
                        {parent.email ? (
                          <a href={`mailto:${parent.email}`} className="text-gray-700 hover:text-green-700 truncate">
                            {parent.email}
                          </a>
                        ) : (
                          <span className="text-gray-400 italic text-xs">Email not provided</span>
                        )}
                      </div>

                      {/* Linked Students List */}
                      <div className="pt-2 border-t border-gray-100">
                        <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                          <GraduationCap size={14} className="text-green-600" />
                          Linked Student{parentChildren.length > 1 ? 's' : ''} ({parentChildren.length}):
                        </p>
                        {parentChildren.length > 0 ? (
                          <div className="space-y-1.5">
                            {parentChildren.map((child) => {
                              const matched = isChildMatched(child);
                              return (
                                <div 
                                  key={child._id}
                                  className={`p-2.5 rounded-xl border transition flex items-center justify-between gap-2 ${
                                    matched 
                                      ? 'bg-emerald-50/80 border-emerald-300 ring-1 ring-emerald-400/40' 
                                      : 'bg-gray-50 border-gray-100'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <p className={`font-bold text-xs truncate ${matched ? 'text-emerald-900' : 'text-gray-800'}`}>
                                        {child.name}
                                      </p>
                                      {matched && (
                                        <span className="px-1.5 py-0.2 bg-emerald-600 text-white text-[9px] font-bold rounded-sm uppercase tracking-wider">
                                          Match
                                        </span>
                                      )}
                                    </div>
                                    <p className={`text-[11px] font-mono ${matched ? 'text-emerald-700 font-semibold' : 'text-gray-500'}`}>
                                      Roll / ID: {child.studentId || child.grNumber || 'N/A'}
                                    </p>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 italic p-2 bg-gray-50 rounded-lg text-center">
                            No students linked
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Card Footer */}
                    <div className="px-5 py-3 bg-gray-50/80 border-t border-gray-100 flex items-center justify-between text-xs">
                      <span className="text-gray-400 font-medium">
                        ID: {parent._id.slice(-6)}
                      </span>
                      <div className="flex items-center gap-2">
                        <button 
                          onClick={() => handleEdit(parent)} 
                          className="px-3 py-1 bg-white hover:bg-gray-100 border border-gray-200 text-gray-700 font-medium rounded-lg transition cursor-pointer"
                        >
                          Edit
                        </button>
                        <button 
                          onClick={() => handleDelete(parent._id)} 
                          className="px-3 py-1 bg-red-50 hover:bg-red-100 text-red-600 font-medium rounded-lg transition cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Create / Edit Modal */}
        {showModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-gray-100 flex flex-col max-h-[90vh]">
              <div className="p-6 border-b bg-gray-50/50 flex justify-between items-center shrink-0">
                <div>
                  <h3 className="text-lg font-bold text-gray-800">
                    {editParentId ? 'Edit Parent Account' : 'Create Parent Account'}
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {editParentId ? 'Update details and student linkages' : 'Link parent account to one or more students'}
                  </p>
                </div>
                <button 
                  onClick={() => setShowModal(false)} 
                  className="p-1 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
              
              <div className="p-6 overflow-y-auto">
                <form id="parentForm" onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium mb-1 text-gray-700">
                      Parent Name <span className="text-red-500">*</span>
                    </label>
                    <input 
                      type="text" 
                      name="name" 
                      required 
                      value={formData.name} 
                      onChange={handleInputChange}
                      placeholder="Enter Parent Full Name"
                      className="w-full p-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none text-sm transition"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-1 text-gray-700">
                      Mobile Number <span className="text-red-500">*</span>
                    </label>
                    <input 
                      type="tel" 
                      name="mobileNumber" 
                      required 
                      value={formData.mobileNumber} 
                      onChange={handleInputChange}
                      placeholder="e.g. 9876543210"
                      className="w-full p-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none text-sm transition"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-1 text-gray-700">
                      Email Address <span className="text-xs text-gray-400 font-normal">(Optional)</span>
                    </label>
                    <input 
                      type="email" 
                      name="email" 
                      value={formData.email} 
                      onChange={handleInputChange}
                      placeholder="e.g. parent@example.com (Optional)"
                      className="w-full p-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none text-sm transition"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-1 text-gray-700">
                      {editParentId ? 'Reset Password' : 'Password'} {!editParentId && <span className="text-red-500">*</span>} 
                      {editParentId && <span className="text-xs text-gray-400 font-normal ml-1">(Leave blank to keep current)</span>}
                    </label>
                    <input 
                      type="text" 
                      name="password" 
                      required={!editParentId} 
                      value={formData.password} 
                      onChange={handleInputChange}
                      className="w-full p-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none text-sm transition"
                      placeholder="e.g. Parent@123"
                    />
                  </div>

                  <div className="pt-2">
                    <label className="block text-sm font-bold mb-2 text-gray-800 flex items-center justify-between">
                      <span>Link Students <span className="text-red-500">*</span></span>
                      <span className="text-xs font-normal text-gray-500">
                        {formData.childrenIds.length} student{formData.childrenIds.length !== 1 ? 's' : ''} selected
                      </span>
                    </label>
                    <input 
                      type="text" 
                      placeholder="Filter students by name or roll number..."
                      value={modalStudentSearch}
                      onChange={(e) => setModalStudentSearch(e.target.value)}
                      className="w-full p-2.5 mb-2 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none text-sm bg-gray-50 transition"
                    />
                    <div className="bg-gray-50 border border-gray-200 rounded-xl p-2 max-h-52 overflow-y-auto space-y-1.5">
                      {/* Always show selected students */}
                      {students.filter(s => formData.childrenIds.includes(s._id)).map(student => (
                        <label key={student._id} className="flex items-center gap-3 p-2 bg-green-50 rounded-lg cursor-pointer border border-green-200 transition">
                          <input 
                            type="checkbox" 
                            className="w-4 h-4 text-green-600 rounded focus:ring-green-500 cursor-pointer"
                            checked={true}
                            onChange={() => handleStudentToggle(student._id)}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-sm text-green-800 truncate">{student.name}</p>
                            <p className="text-xs text-green-600 font-mono">Roll / ID: {student.studentId || 'N/A'}</p>
                          </div>
                        </label>
                      ))}

                      {/* Show search results, excluding already selected */}
                      {modalStudentSearch.trim() !== '' ? (
                        students
                          .filter(s => !formData.childrenIds.includes(s._id))
                          .filter(s => 
                            s.name.toLowerCase().includes(modalStudentSearch.toLowerCase()) || 
                            s.studentId?.toLowerCase().includes(modalStudentSearch.toLowerCase()) ||
                            s.grNumber?.toLowerCase().includes(modalStudentSearch.toLowerCase())
                          )
                          .slice(0, 10)
                          .map(student => (
                            <label key={student._id} className="flex items-center gap-3 p-2 hover:bg-white rounded-lg cursor-pointer border border-transparent hover:border-gray-200 transition">
                              <input 
                                type="checkbox" 
                                className="w-4 h-4 text-green-600 rounded focus:ring-green-500 cursor-pointer"
                                checked={false}
                                onChange={() => handleStudentToggle(student._id)}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-sm text-gray-800 truncate">{student.name}</p>
                                <p className="text-xs text-gray-500 font-mono">Roll / ID: {student.studentId || 'N/A'}</p>
                              </div>
                            </label>
                          ))
                      ) : (
                        formData.childrenIds.length === 0 && (
                          <p className="text-sm text-gray-500 p-4 italic text-center">
                            Type in the box above to find and select students to link.
                          </p>
                        )
                      )}
                    </div>
                  </div>
                </form>
              </div>

              <div className="p-4 border-t bg-gray-50 flex justify-end gap-3 shrink-0">
                <button 
                  type="button" 
                  onClick={() => setShowModal(false)} 
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-xl text-sm font-medium transition cursor-pointer"
                >
                  Cancel
                </button>
                <button 
                  type="submit" 
                  form="parentForm" 
                  className="px-5 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-medium transition shadow-sm cursor-pointer"
                >
                  {editParentId ? 'Update Account' : 'Create Account'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
};

export default PrincipalParents;
