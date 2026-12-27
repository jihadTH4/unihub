package main

import (
	"path/filepath"
	"testing"
)

func TestClassifyWholeWords(t *testing.T) {
	cases := map[string]string{
		"Middleware": CatLectures, "Lecture 3 Middle East": CatLectures, "ميدان العمل": CatLectures,
		"نماذج التصميم": CatLectures, "نموذج OSI": CatLectures, "Finalization": CatLectures,
		"Examples ch2": CatLectures, "Projective Geometry": CatLectures, "مشروعية الإدارة": CatLectures,
		"تكاليف الإنتاج": CatLectures, "Lecture 5": CatLectures,

		"Midterm 2023": CatExams, "MID1": CatExams, "mid_exam_solution": CatExams, "Final Exam": CatExams, "Quiz3": CatExams,
		"quizzes": CatExams, "الامتحان النهائي": CatExams, "اختبارات سابقة": CatExams, "نموذج 3": CatExams, "نموذج أ": CatExams,
		"نماذج": CatExams, "نموذج إجابة الفصل الأول": CatExams, "أسئلة سنوات سابقة": CatExams, "كويز٢": CatExams,

		"HW2": CatAssign, "hw3_solution": CatAssign, "Assignment1": CatAssign, "Sheet 4": CatAssign, "الواجب الأول": CatAssign,
		"مشروع المادة": CatAssign, "تمارين": CatAssign, "التكاليف": CatAssign,
	}
	for name, want := range cases {
		if got := classify("resource", name, name+".pdf", "Week 1"); got != want {
			t.Errorf("classify(%q) = %s, want %s", name, got, want)
		}
		if got := classifyLocal(filepath.Join("old", name+".pdf")); got != want {
			t.Errorf("classifyLocal(%q) = %s, want %s", name, got, want)
		}
	}
	if got := classify("resource", "scan", "scan.pdf", "الامتحانات"); got != CatExams {
		t.Errorf("section name: got %s", got)
	}
	if got := classifyLocal(filepath.Join("نماذج", "scan.pdf")); got != CatExams {
		t.Errorf("folder name: got %s", got)
	}
}
