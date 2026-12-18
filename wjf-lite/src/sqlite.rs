use std::ffi::{c_char, c_int, c_longlong, c_void, CStr, CString};
use std::path::Path;
use std::ptr;

#[repr(C)]
struct Sqlite3 {
    _private: [u8; 0],
}

#[repr(C)]
struct Sqlite3Stmt {
    _private: [u8; 0],
}

const SQLITE_OK: c_int = 0;
const SQLITE_ROW: c_int = 100;
const SQLITE_DONE: c_int = 101;
const SQLITE_NULL: c_int = 5;

extern "C" {
    fn sqlite3_open(filename: *const c_char, pp_db: *mut *mut Sqlite3) -> c_int;
    fn sqlite3_close(db: *mut Sqlite3) -> c_int;
    fn sqlite3_exec(
        db: *mut Sqlite3,
        sql: *const c_char,
        cb: *const c_void,
        arg: *mut c_void,
        errmsg: *mut *mut c_char,
    ) -> c_int;
    fn sqlite3_free(ptr: *mut c_void);
    fn sqlite3_errmsg(db: *mut Sqlite3) -> *const c_char;
    fn sqlite3_prepare_v2(
        db: *mut Sqlite3,
        z_sql: *const c_char,
        n_byte: c_int,
        pp_stmt: *mut *mut Sqlite3Stmt,
        pz_tail: *mut *const c_char,
    ) -> c_int;
    fn sqlite3_bind_text(
        stmt: *mut Sqlite3Stmt,
        idx: c_int,
        val: *const c_char,
        n: c_int,
        dtor: *const c_void,
    ) -> c_int;
    fn sqlite3_bind_int64(stmt: *mut Sqlite3Stmt, idx: c_int, val: c_longlong) -> c_int;
    fn sqlite3_bind_null(stmt: *mut Sqlite3Stmt, idx: c_int) -> c_int;
    fn sqlite3_step(stmt: *mut Sqlite3Stmt) -> c_int;
    fn sqlite3_column_type(stmt: *mut Sqlite3Stmt, i_col: c_int) -> c_int;
    fn sqlite3_column_text(stmt: *mut Sqlite3Stmt, i_col: c_int) -> *const u8;
    fn sqlite3_column_bytes(stmt: *mut Sqlite3Stmt, i_col: c_int) -> c_int;
    fn sqlite3_column_int64(stmt: *mut Sqlite3Stmt, i_col: c_int) -> c_longlong;
    fn sqlite3_finalize(stmt: *mut Sqlite3Stmt) -> c_int;
}

#[allow(dead_code)]
pub enum Param<'a> {
    Text(&'a str),
    Int(i64),
    Null,
}

pub struct DbConn {
    raw: *mut Sqlite3,
}

unsafe impl Send for DbConn {}

impl Drop for DbConn {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            unsafe {
                sqlite3_close(self.raw);
            }
            self.raw = ptr::null_mut();
        }
    }
}

struct StmtGuard(*mut Sqlite3Stmt);

impl Drop for StmtGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                sqlite3_finalize(self.0);
            }
        }
    }
}

impl DbConn {
    pub fn open(path: &Path) -> Result<Self, String> {
        let path_str = path.to_str().ok_or("Database path is not valid UTF-8")?;
        let c_path = CString::new(path_str).map_err(|_| "Null byte in DB path")?;
        let mut raw: *mut Sqlite3 = ptr::null_mut();
        let rc = unsafe { sqlite3_open(c_path.as_ptr(), &mut raw) };
        if rc != SQLITE_OK {
            let msg = if raw.is_null() {
                "sqlite3_open failed".to_string()
            } else {
                let err = unsafe { last_err(raw) };
                unsafe { sqlite3_close(raw) };
                err
            };
            return Err(msg);
        }
        Ok(Self { raw })
    }

    pub fn exec_batch(&self, sql: &str) -> Result<(), String> {
        let c_sql = CString::new(sql).map_err(|_| "Null byte in SQL batch")?;
        let mut err_ptr: *mut c_char = ptr::null_mut();
        let rc = unsafe {
            sqlite3_exec(
                self.raw,
                c_sql.as_ptr(),
                ptr::null(),
                ptr::null_mut(),
                &mut err_ptr,
            )
        };
        if rc != SQLITE_OK {
            let msg = if err_ptr.is_null() {
                unsafe { last_err(self.raw) }
            } else {
                let s = unsafe { CStr::from_ptr(err_ptr) }
                    .to_string_lossy()
                    .into_owned();
                unsafe { sqlite3_free(err_ptr as *mut c_void) };
                s
            };
            return Err(msg);
        }
        Ok(())
    }

    fn prepare_and_bind(&self, sql: &str, params: &[Param<'_>]) -> Result<StmtGuard, String> {
        let c_sql = CString::new(sql).map_err(|_| "Null byte in SQL")?;
        let mut stmt: *mut Sqlite3Stmt = ptr::null_mut();
        let rc = unsafe {
            sqlite3_prepare_v2(
                self.raw,
                c_sql.as_ptr(),
                c_sql.as_bytes().len() as c_int,
                &mut stmt,
                ptr::null_mut(),
            )
        };
        if rc != SQLITE_OK || stmt.is_null() {
            return Err(unsafe { last_err(self.raw) });
        }
        let guard = StmtGuard(stmt);
        let transient = (-1isize) as *const c_void;
        for (i, param) in params.iter().enumerate() {
            let idx = (i + 1) as c_int;
            let brc = match param {
                Param::Text(s) => {
                    let bytes = s.as_bytes();
                    unsafe {
                        sqlite3_bind_text(
                            guard.0,
                            idx,
                            bytes.as_ptr() as *const c_char,
                            bytes.len() as c_int,
                            transient,
                        )
                    }
                }
                Param::Int(n) => unsafe { sqlite3_bind_int64(guard.0, idx, *n as c_longlong) },
                Param::Null => unsafe { sqlite3_bind_null(guard.0, idx) },
            };
            if brc != SQLITE_OK {
                return Err(unsafe { last_err(self.raw) });
            }
        }
        Ok(guard)
    }

    pub fn execute(&self, sql: &str, params: &[Param<'_>]) -> Result<(), String> {
        let guard = self.prepare_and_bind(sql, params)?;
        let rc = unsafe { sqlite3_step(guard.0) };
        if rc != SQLITE_DONE && rc != SQLITE_ROW {
            return Err(unsafe { last_err(self.raw) });
        }
        Ok(())
    }

    pub fn query_one<T, F>(&self, sql: &str, params: &[Param<'_>], map: F) -> Result<Option<T>, String>
    where
        F: FnOnce(&Row<'_>) -> T,
    {
        let guard = self.prepare_and_bind(sql, params)?;
        let rc = unsafe { sqlite3_step(guard.0) };
        if rc == SQLITE_ROW {
            let row = Row {
                stmt: guard.0,
                _marker: std::marker::PhantomData,
            };
            Ok(Some(map(&row)))
        } else if rc == SQLITE_DONE {
            Ok(None)
        } else {
            Err(unsafe { last_err(self.raw) })
        }
    }

    pub fn query_all<T, F>(&self, sql: &str, params: &[Param<'_>], mut map: F) -> Result<Vec<T>, String>
    where
        F: FnMut(&Row<'_>) -> T,
    {
        let guard = self.prepare_and_bind(sql, params)?;
        let mut items = Vec::new();
        loop {
            let rc = unsafe { sqlite3_step(guard.0) };
            if rc == SQLITE_ROW {
                let row = Row {
                    stmt: guard.0,
                    _marker: std::marker::PhantomData,
                };
                items.push(map(&row));
            } else if rc == SQLITE_DONE {
                break;
            } else {
                return Err(unsafe { last_err(self.raw) });
            }
        }
        Ok(items)
    }
}

pub struct Row<'a> {
    stmt: *mut Sqlite3Stmt,
    // Keep lifetime tied to Row borrow
    _marker: std::marker::PhantomData<&'a ()>,
}

// Wait: construct Row without exposing _marker outside module
impl<'a> Row<'a> {
    pub fn get_text(&self, col: usize) -> Option<String> {
        let c = col as c_int;
        let ty = unsafe { sqlite3_column_type(self.stmt, c) };
        if ty == SQLITE_NULL {
            return None;
        }
        let ptr = unsafe { sqlite3_column_text(self.stmt, c) };
        if ptr.is_null() {
            return Some(String::new());
        }
        let len = unsafe { sqlite3_column_bytes(self.stmt, c) } as usize;
        let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
        Some(String::from_utf8_lossy(slice).into_owned())
    }

    pub fn get_int(&self, col: usize) -> Option<i64> {
        let c = col as c_int;
        let ty = unsafe { sqlite3_column_type(self.stmt, c) };
        if ty == SQLITE_NULL {
            return None;
        }
        Some(unsafe { sqlite3_column_int64(self.stmt, c) } as i64)
    }
}

unsafe fn last_err(db: *mut Sqlite3) -> String {
    let ptr = sqlite3_errmsg(db);
    if ptr.is_null() {
        return "SQLite error".to_string();
    }
    CStr::from_ptr(ptr).to_string_lossy().into_owned()
}
