use std::collections::HashSet;

use sqlparser::ast::{
    Expr, FunctionArguments, GroupByExpr, Query, Select, SetExpr, Statement, TableFactor,
    TableWithJoins, Value,
};
use sqlparser::dialect::{Dialect, GenericDialect, MySqlDialect, PostgreSqlDialect, SQLiteDialect};
use sqlparser::parser::Parser;
use sqlparser::tokenizer::{Token, Tokenizer, Whitespace};

pub const MAX_READONLY_ROWS: u64 = 50;

const FORBIDDEN_FUNCTIONS: &[&str] = &[
    "pg_read_file",
    "pg_read_binary_file",
    "pg_ls_dir",
    "pg_stat_file",
    "lo_import",
    "lo_export",
    "dblink",
    "dblink_exec",
    "load_file",
];

fn pick_dialect(db_type: &str) -> Box<dyn Dialect> {
    match db_type.trim().to_ascii_lowercase().as_str() {
        "postgresql" | "postgres" => Box::new(PostgreSqlDialect {}),
        "mysql" => Box::new(MySqlDialect {}),
        "sqlite" => Box::new(SQLiteDialect {}),
        _ => Box::new(GenericDialect {}),
    }
}

fn reject_comments(sql: &str, dialect: &dyn Dialect) -> Result<(), String> {
    let tokens = Tokenizer::new(dialect, sql)
        .tokenize()
        .map_err(|e| format!("Cú pháp SQL không hợp lệ: {e}"))?;
    for tok in tokens {
        if let Token::Whitespace(
            Whitespace::SingleLineComment { .. } | Whitespace::MultiLineComment(_),
        ) = tok
        {
            return Err("Không cho phép comment trong câu lệnh SQL.".to_string());
        }
    }
    Ok(())
}

fn clean_ident(raw: &str) -> String {
    raw.trim_matches(|c| matches!(c, '"' | '`' | '[' | ']'))
        .to_ascii_lowercase()
}

fn check_expr(
    expr: &Expr,
    allowed_lower: &HashSet<String>,
    cte_names: &HashSet<String>,
    found_physical: &mut bool,
) -> Result<(), String> {
    match expr {
        Expr::Subquery(sub) => check_query(sub, allowed_lower, cte_names, found_physical),
        Expr::InSubquery { expr, subquery, .. } => {
            check_expr(expr, allowed_lower, cte_names, found_physical)?;
            check_query(subquery, allowed_lower, cte_names, found_physical)
        }
        Expr::Exists { subquery, .. } => {
            check_query(subquery, allowed_lower, cte_names, found_physical)
        }
        Expr::InList { expr, list, .. } => {
            check_expr(expr, allowed_lower, cte_names, found_physical)?;
            for item in list {
                check_expr(item, allowed_lower, cte_names, found_physical)?;
            }
            Ok(())
        }
        Expr::BinaryOp { left, right, .. } => {
            check_expr(left, allowed_lower, cte_names, found_physical)?;
            check_expr(right, allowed_lower, cte_names, found_physical)
        }
        Expr::UnaryOp { expr, .. } | Expr::Nested(expr) | Expr::Cast { expr, .. } => {
            check_expr(expr, allowed_lower, cte_names, found_physical)
        }
        Expr::Between {
            expr, low, high, ..
        } => {
            check_expr(expr, allowed_lower, cte_names, found_physical)?;
            check_expr(low, allowed_lower, cte_names, found_physical)?;
            check_expr(high, allowed_lower, cte_names, found_physical)
        }
        Expr::Case {
            operand,
            conditions,
            results,
            else_result,
        } => {
            if let Some(op) = operand {
                check_expr(op, allowed_lower, cte_names, found_physical)?;
            }
            for c in conditions {
                check_expr(c, allowed_lower, cte_names, found_physical)?;
            }
            for r in results {
                check_expr(r, allowed_lower, cte_names, found_physical)?;
            }
            if let Some(el) = else_result {
                check_expr(el, allowed_lower, cte_names, found_physical)?;
            }
            Ok(())
        }
        Expr::Function(func) => {
            let fn_name = func
                .name
                .0
                .last()
                .map(|id| clean_ident(&id.to_string()))
                .unwrap_or_default();
            if FORBIDDEN_FUNCTIONS.contains(&fn_name.as_str()) {
                return Err(format!("Hàm SQL '{fn_name}' bị cấm trong chế độ Read-Only."));
            }
            if let FunctionArguments::List(arg_list) = &func.args {
                for arg in &arg_list.args {
                    if let sqlparser::ast::FunctionArg::Unnamed(
                        sqlparser::ast::FunctionArgExpr::Expr(e),
                    )
                    | sqlparser::ast::FunctionArg::Named {
                        arg: sqlparser::ast::FunctionArgExpr::Expr(e),
                        ..
                    } = arg
                    {
                        check_expr(e, allowed_lower, cte_names, found_physical)?;
                    }
                }
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

fn check_table_factor(
    relation: &TableFactor,
    allowed_lower: &HashSet<String>,
    cte_names: &HashSet<String>,
    found_physical: &mut bool,
) -> Result<(), String> {
    match relation {
        TableFactor::Table { name, .. } => {
            let parts: Vec<String> = name.0.iter().map(|id| clean_ident(&id.to_string())).collect();
            let full = parts.join(".");
            let last = parts.last().cloned().unwrap_or_default();
            if last.is_empty() {
                return Err("Tên bảng không hợp lệ.".to_string());
            }
            if parts.len() == 1 && cte_names.contains(&last) {
                return Ok(());
            }
            let allowed = allowed_lower.contains(&full)
                || allowed_lower.iter().any(|a| !a.contains('.') && a == &last);
            if !allowed {
                return Err(format!(
                    "Bảng '{full}' không nằm trong danh sách allowed_tables."
                ));
            }
            *found_physical = true;
            Ok(())
        }
        TableFactor::Derived { subquery, .. } => {
            check_query(subquery, allowed_lower, cte_names, found_physical)
        }
        TableFactor::NestedJoin {
            table_with_joins, ..
        } => check_table_with_joins(table_with_joins, allowed_lower, cte_names, found_physical),
        _ => Err("Kiểu nguồn bảng không được hỗ trợ trong truy vấn Read-Only.".to_string()),
    }
}

fn check_table_with_joins(
    twj: &TableWithJoins,
    allowed_lower: &HashSet<String>,
    cte_names: &HashSet<String>,
    found_physical: &mut bool,
) -> Result<(), String> {
    check_table_factor(&twj.relation, allowed_lower, cte_names, found_physical)?;
    for join in &twj.joins {
        check_table_factor(&join.relation, allowed_lower, cte_names, found_physical)?;
        match &join.join_operator {
            sqlparser::ast::JoinOperator::Inner(c)
            | sqlparser::ast::JoinOperator::LeftOuter(c)
            | sqlparser::ast::JoinOperator::RightOuter(c)
            | sqlparser::ast::JoinOperator::FullOuter(c) => {
                if let sqlparser::ast::JoinConstraint::On(expr) = c {
                    check_expr(expr, allowed_lower, cte_names, found_physical)?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn check_select(
    select: &Select,
    allowed_lower: &HashSet<String>,
    cte_names: &HashSet<String>,
    found_physical: &mut bool,
) -> Result<(), String> {
    if select.into.is_some() {
        return Err("Không cho phép SELECT INTO trong truy vấn Read-Only.".to_string());
    }
    for twj in &select.from {
        check_table_with_joins(twj, allowed_lower, cte_names, found_physical)?;
    }
    for item in &select.projection {
        match item {
            sqlparser::ast::SelectItem::UnnamedExpr(e)
            | sqlparser::ast::SelectItem::ExprWithAlias { expr: e, .. } => {
                check_expr(e, allowed_lower, cte_names, found_physical)?;
            }
            _ => {}
        }
    }
    if let Some(sel) = &select.selection {
        check_expr(sel, allowed_lower, cte_names, found_physical)?;
    }
    if let GroupByExpr::Expressions(exprs, _) = &select.group_by {
        for expr in exprs {
            check_expr(expr, allowed_lower, cte_names, found_physical)?;
        }
    }
    if let Some(having) = &select.having {
        check_expr(having, allowed_lower, cte_names, found_physical)?;
    }
    if let Some(qualify) = &select.qualify {
        check_expr(qualify, allowed_lower, cte_names, found_physical)?;
    }
    Ok(())
}

fn check_set_expr(
    body: &SetExpr,
    allowed_lower: &HashSet<String>,
    cte_names: &HashSet<String>,
    found_physical: &mut bool,
) -> Result<(), String> {
    match body {
        SetExpr::Select(select) => check_select(select, allowed_lower, cte_names, found_physical),
        SetExpr::Query(sub) => check_query(sub, allowed_lower, cte_names, found_physical),
        SetExpr::SetOperation { left, right, .. } => {
            check_set_expr(left, allowed_lower, cte_names, found_physical)?;
            check_set_expr(right, allowed_lower, cte_names, found_physical)
        }
        _ => Err("Chỉ cho phép câu lệnh SELECT (Read-Only).".to_string()),
    }
}

fn check_query(
    query: &Query,
    allowed_lower: &HashSet<String>,
    parent_ctes: &HashSet<String>,
    found_physical: &mut bool,
) -> Result<(), String> {
    if !query.locks.is_empty() {
        return Err("Không cho phép khóa bản ghi (FOR UPDATE/SHARE) trong Read-Only.".to_string());
    }
    let mut cte_names = parent_ctes.clone();
    if let Some(with) = &query.with {
        for cte in &with.cte_tables {
            let alias = clean_ident(&cte.alias.name.to_string());
            check_query(&cte.query, allowed_lower, &cte_names, found_physical)?;
            cte_names.insert(alias);
        }
    }
    check_set_expr(&query.body, allowed_lower, &cte_names, found_physical)?;
    if let Some(order_by) = &query.order_by {
        for ob in &order_by.exprs {
            check_expr(&ob.expr, allowed_lower, &cte_names, found_physical)?;
        }
    }
    Ok(())
}

pub fn validate_readonly_sql(
    sql_query: &str,
    db_type: &str,
    allowed_tables: &[String],
) -> Result<String, String> {
    let cleaned = sql_query.trim();
    if cleaned.is_empty() {
        return Err("Câu lệnh SQL không được để trống.".to_string());
    }

    let dialect = pick_dialect(db_type);
    reject_comments(cleaned, dialect.as_ref())?;

    let mut statements = Parser::parse_sql(dialect.as_ref(), cleaned)
        .map_err(|e| format!("Cú pháp SQL không hợp lệ: {e}"))?;
    if statements.len() != 1 {
        return Err("Không cho phép nhiều câu lệnh SQL cùng lúc.".to_string());
    }

    let stmt = statements.pop().unwrap();
    let mut query = match stmt {
        Statement::Query(q) => q,
        _ => return Err("Chỉ cho phép câu lệnh SELECT (Read-Only).".to_string()),
    };

    let allowed_lower: HashSet<String> = allowed_tables
        .iter()
        .map(|t| clean_ident(t))
        .filter(|t| !t.is_empty())
        .collect();
    let cte_names = HashSet::new();
    let mut found_physical = false;

    check_query(&query, &allowed_lower, &cte_names, &mut found_physical)?;
    if !found_physical {
        return Err("Câu lệnh SELECT phải chỉ rõ bảng trong mệnh đề FROM.".to_string());
    }

    // Ép LIMIT <= MAX_READONLY_ROWS trên AST và xóa FETCH để tránh xung đột cú pháp PostgreSQL
    if let Some(fetch) = query.fetch.take() {
        let clamped_fetch = fetch
            .quantity
            .as_ref()
            .and_then(|expr| match expr {
                Expr::Value(Value::Number(num_str, _)) => num_str.parse::<u64>().ok(),
                _ => None,
            })
            .filter(|&v| v > 0 && v <= MAX_READONLY_ROWS)
            .unwrap_or(MAX_READONLY_ROWS);
        query.limit = Some(Expr::Value(Value::Number(
            clamped_fetch.to_string(),
            false,
        )));
    } else {
        let needs_clamp = match &query.limit {
            None => true,
            Some(Expr::Value(Value::Number(num_str, _))) => {
                num_str.parse::<u64>().map(|v| v == 0 || v > MAX_READONLY_ROWS).unwrap_or(true)
            }
            Some(_) => true,
        };
        if needs_clamp {
            query.limit = Some(Expr::Value(Value::Number(
                MAX_READONLY_ROWS.to_string(),
                false,
            )));
        }
    }

    Ok(query.to_string())
}

#[cfg(test)]
mod tests {
    use super::validate_readonly_sql;

    #[test]
    fn allows_select_with_cte_and_enforces_limit() {
        let allowed = vec!["documents".to_string(), "chunks".to_string()];
        let sql = "WITH recent AS (SELECT id, title FROM documents) SELECT r.id, r.title FROM recent r JOIN chunks c ON c.document_id = r.id";
        let res = validate_readonly_sql(sql, "postgresql", &allowed).unwrap();
        assert!(res.contains("LIMIT 50"));
    }

    #[test]
    fn clamps_excessive_limit() {
        let allowed = vec!["documents".to_string()];
        let res = validate_readonly_sql("SELECT id FROM documents LIMIT 500", "postgresql", &allowed).unwrap();
        assert!(res.ends_with("LIMIT 50"));
    }

    #[test]
    fn allows_keyword_inside_string_literal() {
        let allowed = vec!["documents".to_string()];
        let res = validate_readonly_sql(
            "SELECT id FROM documents WHERE status = 'DELETE_PENDING'",
            "postgresql",
            &allowed,
        );
        assert!(res.is_ok());
    }

    #[test]
    fn blocks_subquery_to_unauthorized_table() {
        let allowed = vec!["documents".to_string()];
        let res = validate_readonly_sql(
            "SELECT id FROM documents WHERE id IN (SELECT tenant_id FROM users)",
            "postgresql",
            &allowed,
        );
        assert!(res.is_err());
    }

    #[test]
    fn blocks_write_and_multi_statement() {
        let allowed = vec!["documents".to_string()];
        assert!(validate_readonly_sql("DELETE FROM documents", "postgresql", &allowed).is_err());
        assert!(validate_readonly_sql("SELECT id FROM documents; DROP TABLE documents", "postgresql", &allowed).is_err());
        assert!(validate_readonly_sql("SELECT id FROM documents -- comment", "postgresql", &allowed).is_err());
    }

    #[test]
    fn clamps_fetch_first_and_blocks_dangerous_functions() {
        let allowed = vec!["public.documents".to_string()];
        let fetched = validate_readonly_sql(
            "SELECT id FROM public.documents FETCH FIRST 200 ROWS ONLY",
            "postgresql",
            &allowed,
        )
        .unwrap();
        assert!(fetched.ends_with("LIMIT 50"));
        assert!(!fetched.to_uppercase().contains("FETCH"));

        assert!(validate_readonly_sql(
            "SELECT pg_read_file('/etc/passwd') FROM public.documents",
            "postgresql",
            &allowed,
        )
        .is_err());

        assert!(validate_readonly_sql(
            "SELECT id FROM public.documents ORDER BY (SELECT count(*) FROM users)",
            "postgresql",
            &allowed,
        )
        .is_err());
    }
}
