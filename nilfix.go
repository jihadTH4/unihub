package main

import "reflect"

// emptyLists returns v with every nil slice replaced by an empty one, so the JSON has []
// instead of null. The page does things like d.files.some(…): a null there broke whole
// screens (an empty course showed «Cannot read properties of null»). Maps and pointers
// that are nil stay null (those mean "not set"). Any problem → the original value is used.
func emptyLists(v any) (out any) {
	defer func() {
		if recover() != nil {
			out = v
		}
	}()
	if v == nil {
		return v
	}
	return nilFix(reflect.ValueOf(v)).Interface()
}

func nilFix(v reflect.Value) reflect.Value {
	switch v.Kind() {
	case reflect.Interface:
		if v.IsNil() {
			return v
		}
		return nilFix(v.Elem())
	case reflect.Pointer:
		if v.IsNil() {
			return v
		}
		e := nilFix(v.Elem())
		p := reflect.New(e.Type())
		p.Elem().Set(e)
		return p
	case reflect.Slice:
		if v.Type().Elem().Kind() == reflect.Uint8 { // []byte is a string in JSON
			return v
		}
		if v.IsNil() {
			return reflect.MakeSlice(v.Type(), 0, 0)
		}
		out := reflect.MakeSlice(v.Type(), v.Len(), v.Len())
		for i := 0; i < v.Len(); i++ {
			out.Index(i).Set(nilFix(v.Index(i)))
		}
		return out
	case reflect.Map:
		if v.IsNil() {
			return v
		}
		out := reflect.MakeMapWithSize(v.Type(), v.Len())
		it := v.MapRange()
		for it.Next() {
			out.SetMapIndex(it.Key(), nilFix(it.Value()))
		}
		return out
	case reflect.Struct:
		t := v.Type()
		for i := 0; i < t.NumField(); i++ {
			if !t.Field(i).IsExported() { // e.g. time.Time: leave as is
				return v
			}
		}
		out := reflect.New(t).Elem()
		out.Set(v)
		for i := 0; i < t.NumField(); i++ {
			out.Field(i).Set(nilFix(v.Field(i)))
		}
		return out
	}
	return v
}
