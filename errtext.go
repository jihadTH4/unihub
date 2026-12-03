package main

import (
	"context"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"syscall"
)

// NetError is a connection problem described in plain Arabic (never a raw Go error).
type NetError struct{ Msg string }

func (e *NetError) Error() string { return e.Msg }

// netWrap turns a low-level network error into a NetError; other errors come back unchanged.
// who: the service, e.g. "المودل", "GitHub".
func netWrap(err error, who string) error {
	if err == nil {
		return nil
	}
	var ne *NetError
	if errors.As(err, &ne) {
		return err
	}
	msg := netMessage(err, who)
	if msg == "" {
		return err
	}
	return &NetError{Msg: msg}
}

func netMessage(err error, who string) string {
	var dns *net.DNSError
	var unk x509.UnknownAuthorityError
	var host x509.HostnameError
	var inv x509.CertificateInvalidError
	var nerr net.Error
	s := strings.ToLower(err.Error())
	switch {
	case errors.As(err, &unk) || errors.As(err, &host) || errors.As(err, &inv) || strings.Contains(s, "certificate"):
		return "تعذر إنشاء اتصال آمن مع " + who + ". تأكد من تاريخ الجهاز وساعته، أو من أن الشبكة لا تعترض الاتصال."
	case errors.As(err, &dns) || strings.Contains(s, "no such host") || strings.Contains(s, "server misbehaving"):
		return "لا يوجد اتصال بالإنترنت، أو تعذّر العثور على عنوان " + who + ". تأكد من اتصالك ثم أعد المحاولة."
	case errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &nerr) && nerr.Timeout()) || strings.Contains(s, "timeout") || strings.Contains(s, "deadline exceeded"):
		return "استغرق الاتصال بـ" + who + " وقتاً طويلاً. قد يكون الإنترنت ضعيفاً، سنعيد المحاولة تلقائياً."
	case errors.Is(err, syscall.ECONNREFUSED) || strings.Contains(s, "connection refused") || strings.Contains(s, "actively refused"):
		return "رفض " + who + " الاتصال. قد تكون الخدمة متوقفة مؤقتاً، حاول لاحقاً."
	case errors.Is(err, syscall.ECONNRESET) || strings.Contains(s, "connection reset") || strings.Contains(s, "eof") || strings.Contains(s, "broken pipe"):
		return "انقطع الاتصال بـ" + who + " أثناء العمل. تأكد من الإنترنت وسنعيد المحاولة."
	case strings.Contains(s, "proxy") || strings.Contains(s, "forbidden"):
		return "الشبكة الحالية تمنع الوصول إلى " + who + " (جدار ناري أو خادم وسيط). جرّب شبكة أخرى."
	case strings.Contains(s, "network is unreachable") || strings.Contains(s, "no route to host") || strings.Contains(s, "dial tcp") || strings.Contains(s, "wsarecv") || strings.Contains(s, "wsasend"):
		return "لا يوجد اتصال بالإنترنت حالياً. سيعمل البرنامج بما هو محفوظ على جهازك، وتتم المزامنة تلقائياً عند عودة الاتصال."
	}
	var ue *url.Error
	if errors.As(err, &ue) { // any other failed request: never show the raw Go text
		return "تعذر الاتصال بـ" + who + ". تأكد من الإنترنت ثم أعد المحاولة."
	}
	return ""
}

// httpErr describes a bad HTTP status in plain Arabic.
func httpErr(code int) error {
	switch {
	case code == 401 || code == 403:
		return fmt.Errorf("الموقع رفض الوصول (رمز %d). قد يكون الملف خاصاً أو يحتاج تسجيل دخول", code)
	case code == 404 || code == 410:
		return fmt.Errorf("الملف غير موجود أو حُذف من الموقع (رمز %d)", code)
	case code == 429:
		return fmt.Errorf("الموقع يطلب التمهّل بسبب كثرة الطلبات (رمز 429). حاول بعد قليل")
	case code >= 500:
		return fmt.Errorf("الموقع يواجه مشكلة مؤقتة (رمز %d). حاول لاحقاً", code)
	}
	return fmt.Errorf("رد غير متوقع من الموقع (رمز %d)", code)
}

// friendly returns a reader-friendly Arabic text for any error.
func friendly(err error) string {
	if err == nil {
		return ""
	}
	return netWrap(err, "الخادم").Error()
}

func isNetErr(err error) bool {
	var ne *NetError
	return errors.As(err, &ne)
}

// netWrapRedact: like netWrap, but a non-network error keeps the redacted text (tokens never leak).
func netWrapRedact(err error, who string) error {
	if w := netWrap(err, who); isNetErr(w) {
		return w
	}
	return errors.New(redact(err.Error()))
}
