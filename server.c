#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <winsock2.h>
#include <ws2tcpip.h>

#pragma comment(lib, "ws2_32.lib")

#ifndef PORT
#define PORT 8080             /* override with -DPORT=xxxx when building */
#endif
#define RECV_TIMEOUT_MS 1000    /* an idle connection must not block the single-threaded loop */
#define BUFFER_SIZE (256 * 1024)
#define MAX_PLAN_DAYS 1826      /* deadlines at most ~5 years ahead keeps every request fast */
#define MAX_GOALS 3
#define MAX_GOAL_NAME_BYTES 512
#define MIN_SAVE_PCT 60.0
#define MAX_HISTORY 4000
#define MAX_AMOUNT 1000000000.0  /* 1 billion baht: anything bigger is a typo, not a plan */
#define MAX_TODAY_SPENDS 20
#define LATE_SEARCH_DAYS 730     /* how far ahead a late goal's new date is searched */
#define TZ_OFFSET_SECONDS (7 * 3600) /* Asia/Bangkok = UTC+7 all year (no daylight saving) */      /* today's expenses kept for "Undo last expense" */

/* ---- Weekday-aware limits: Mon-Thu get 8 shares, Fri-Sun get 12 shares.
 *      Shares are normalised so one full week still spends exactly 7 "normal" days. */
#define WEEKDAY_SHARE_MON_THU 8.0
#define WEEKDAY_SHARE_FRI_SUN 12.0

/* ---- Streaks: a day with zero spending earns +10% on the next day's allowance. */
#define NO_SPEND_BONUS_RATIO 0.10

/* ---- Dynamic amortization (Discipline mode): an overspend is paid back over the
 *      next N days, and a day's allowance never drops below 50% of its normal size. */
#define AMORT_WINDOW_DAYS 7
#define AMORT_FLOOR_RATIO 0.50

/* ---- Pre-payday ease: before the first salary only the saving the deadlines need
 *      is locked, checked as if the user overspent by 20% every day (safety buffer). */
#define EASE_STRESS_RATIO 1.20

/* ---- Monte Carlo forecast */
#define MC_ITERATIONS 1000
#define MC_SEED 2026u
#define MC_MIN_HISTORY 3
#define MC_DEFAULT_RATIO_MEAN 1.0
#define MC_DEFAULT_RATIO_SD 0.30
#define MC_PATH_POINTS 61         /* fan chart resolution (points per timeline) */
#define MC_SAMPLE_PATHS 24        /* whole timelines drawn behind the fan */
#define MAX_SIM_TRACK_DAYS 2000   /* longer than the 5-year deadline cap */
#define SERIES_DAYS 60            /* history days in the z-score chart */

/* ---- EMA + z-score anomaly detection */
#define EMA_FAST_DAYS 3
#define EMA_SLOW_DAYS 14
#define ANOMALY_MIN_DAYS 5
#define ANOMALY_Z_THRESHOLD 2.0
#define VELOCITY_ALERT_RATIO 1.5

#define PI_CONST 3.14159265358979323846

typedef struct {
    char name[MAX_GOAL_NAME_BYTES];
    double price;
    char deadline[32];
    double saved;
    int delayed_days;
    int pending_delay;
    int late_days;          // days its deadline was auto-moved after it was missed
    char status[64];
} Goal;

typedef struct {
    char mode[16];          // "chill" or "discipline"
    double balance;
    double monthly_income;
    double save_pct;        // split in use today (Discipline may raise it temporarily)
    char current_date[32];
    double spent_today;
    int days_passed;
    double base_save_pct;   // split the user chose; Discipline relaxes back to this
    double amort_debt;      // overspend still being paid back (Discipline only)
    int amort_days_left;    // days left in the payback window
    double today_spends[MAX_TODAY_SPENDS]; // today's expenses, oldest first (for undo)
    int today_spend_count;
    int goal_count;
    Goal goals[MAX_GOALS];
} PlanState;

typedef struct {
    char date[32];
    double spent;
    double limit;
    double saved;
    int overspent;
} HistoryRow;

typedef struct {
    double daily_100;       // today's whole pool (save + spend)
    double daily_save;      // planned lock-in today
    double daily_spend;     // plain split allowance, before weekday/bonus/payback
    double today_save_pct;  // split used today: eased below save_pct before the first payday
    double weekday_weight;  // 0.82 Mon-Thu, 1.24 Fri-Sun
    double bonus;           // no-spend-day bonus added today
    double plan_cap;        // weighted allowance + bonus (what payback is measured against)
    double installment;     // amortized payback taken out of today's allowance
    double eff_cap;         // what the user may actually spend today
    double spend_cushion;
    int days_left;
    int paydays_left;
    int days_to_payday;
    int req_save_pct;
    int pending_delay;      // deadline delay if the day closed now
    int preview_disc_pct;   // tomorrow's split if the day closed now
    double preview_debt;    // payback debt tomorrow if the day closed now
    int preview_amort_days;
    int preview_late_goals; // goals that would miss their date if the day closed now
    char status[64];
} DailyMetrics;

typedef struct {
    int history_days;
    int streak;             // consecutive most-recent days within budget
    int best_streak;
    int no_spend_days;
    int yesterday_no_spend;
} StreakInfo;

/* ===================================================================
 * Calendar maths on integer day numbers (days since 1970-01-01).
 * Integer days avoid mktime()/DST issues and make the simulators fast.
 * =================================================================== */

int is_leap_year(int y) {
    return ((y % 4 == 0 && y % 100 != 0) || (y % 400 == 0));
}

int days_in_month(int y, int m) {
    static const int dm[13] = {0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if (m == 2 && is_leap_year(y)) return 29;
    return dm[m];
}

long days_from_civil(int y, int m, int d) {
    y -= (m <= 2);
    long era = (y >= 0 ? y : y - 399) / 400;
    long yoe = y - era * 400;
    long doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1;
    long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + doe - 719468;
}

void civil_from_days(long z, int *y, int *m, int *d) {
    z += 719468;
    long era = (z >= 0 ? z : z - 146096) / 146097;
    long doe = z - era * 146097;
    long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    long mp = (5 * doy + 2) / 153;
    *d = (int)(doy - (153 * mp + 2) / 5 + 1);
    *m = (int)(mp < 10 ? mp + 3 : mp - 9);
    *y = (int)(yoe + era * 400 + (*m <= 2));
}

/* 0 = Sunday ... 6 = Saturday */
int weekday_from_days(long z) {
    return (int)(z >= -4 ? (z + 4) % 7 : (z + 5) % 7 + 6);
}

long date_to_days(const char *date_str) {
    int y, m, d;
    if (sscanf(date_str, "%d-%d-%d", &y, &m, &d) != 3) return 0;
    return days_from_civil(y, m, d);
}

void days_to_date(long z, char *out, size_t out_size) {
    int y, m, d;
    civil_from_days(z, &y, &m, &d);
    snprintf(out, out_size, "%04d-%02d-%02d", y, m, d);
}

int is_month_end_days(long z) {
    int y, m, d;
    civil_from_days(z, &y, &m, &d);
    return d == days_in_month(y, m);
}

int is_month_end(const char *date_str) {
    return is_month_end_days(date_to_days(date_str));
}

int is_valid_iso_date(const char *date_str) {
    int y, m, d;
    if (!date_str || strlen(date_str) != 10) return 0;
    if (date_str[4] != '-' || date_str[7] != '-') return 0;
    if (sscanf(date_str, "%d-%d-%d", &y, &m, &d) != 3) return 0;
    if (y < 2000 || y > 2100 || m < 1 || m > 12) return 0;
    if (d < 1 || d > days_in_month(y, m)) return 0;
    return 1;
}

/* NULL if the deadline is acceptable for a plan on current_date, else an error code. */
const char *deadline_error(const char *deadline, const char *current_date) {
    if (!is_valid_iso_date(deadline) || strcmp(deadline, current_date) < 0) return "ERR_PAST_DATE";
    if (date_to_days(deadline) - date_to_days(current_date) > MAX_PLAN_DAYS) return "ERR_DEADLINE_TOO_FAR";
    return NULL;
}

int count_days_between_dates(const char *start_date, const char *target_date) {
    long diff = date_to_days(target_date) - date_to_days(start_date);
    return (diff < 0) ? 0 : (int)diff;
}

void add_days_to_date(const char *date_str, int add_days, char *out_date, size_t out_size) {
    if (!is_valid_iso_date(date_str)) {
        snprintf(out_date, out_size, "%s", date_str);
        return;
    }
    days_to_date(date_to_days(date_str) + add_days, out_date, out_size);
}

/* Month-end paydays strictly after `cur` and strictly before `max_dl`. */
int count_paydays_between(long cur, long max_dl) {
    int count = 0;
    int y, m, d;
    civil_from_days(cur, &y, &m, &d);
    while (1) {
        long pay = days_from_civil(y, m, days_in_month(y, m));
        if (pay >= max_dl) break;
        if (pay > cur) count++;
        if (++m > 12) { m = 1; y++; }
    }
    return count;
}

int count_paydays_before_deadline(const char *current_date, const char *deadline) {
    return count_paydays_between(date_to_days(current_date), date_to_days(deadline));
}

/* Days until the next month-end payday, or 0 if no payday comes before max_dl. */
int days_to_next_payday(long cur, long max_dl) {
    int y, m, d;
    civil_from_days(cur, &y, &m, &d);
    if (d >= days_in_month(y, m)) {
        if (++m > 12) { m = 1; y++; }
    }
    long next_pay = days_from_civil(y, m, days_in_month(y, m));
    if (next_pay >= max_dl) return 0;
    return (int)(next_pay - cur);
}

/* Two-phase pool: before payday, cash is stretched only until payday;
 * otherwise it is stretched to the last deadline. */
double daily_pool_on(double balance, double monthly_income, long cur, long max_dl) {
    long days_to_max = max_dl - cur;
    if (balance <= 0.0 || days_to_max <= 0) return 0.0;
    if (monthly_income > 0.0) {
        int dtp = days_to_next_payday(cur, max_dl);
        if (dtp > 0) return balance / (double)dtp;
    }
    return balance / (double)days_to_max;
}

/* [E] Weekday-aware limits */
double weekday_weight(long day) {
    int wd = weekday_from_days(day);
    double share = (wd == 0 || wd == 5 || wd == 6) ? WEEKDAY_SHARE_FRI_SUN : WEEKDAY_SHARE_MON_THU;
    double avg_share = (4.0 * WEEKDAY_SHARE_MON_THU + 3.0 * WEEKDAY_SHARE_FRI_SUN) / 7.0;
    return share / avg_share;
}

const char *weekday_name(long day) {
    static const char *names[7] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"};
    return names[weekday_from_days(day)];
}

/* [Algo 3] Dynamic amortization: today's slice of the payback debt.
 * The slice is debt / days_left, but the allowance never falls below
 * AMORT_FLOOR_RATIO of its normal size, so a bad Friday never makes Saturday 0. */
double amortized_installment(double plan_cap, double debt, int days_left) {
    if (debt <= 0.005 || days_left <= 0 || plan_cap <= 0.0) return 0.0;
    double inst = debt / (double)days_left;
    double max_inst = plan_cap * (1.0 - AMORT_FLOOR_RATIO);
    if (inst > max_inst) inst = max_inst;
    return inst;
}

/* Pre-payday ease: the cash a plan starts with is last month's leftovers, so
 * until the FIRST salary after the plan started, only the saving the deadlines
 * actually need is locked. Returns the day that window ends (the payday), or 0
 * when there is no window (no salary, plan started on a payday, or no payday
 * before the last deadline). From that payday on the normal split applies. */
long ease_window_end(const PlanState *st, long max_dl) {
    if (st->monthly_income <= 0.0) return 0;
    long start = date_to_days(st->current_date) - st->days_passed;
    int y, m, d;
    civil_from_days(start, &y, &m, &d);
    if (d == days_in_month(y, m)) return 0;
    long payday = days_from_civil(y, m, days_in_month(y, m));
    return (payday < max_dl) ? payday : 0;
}

/* ===================================================================
 * Small helpers
 * =================================================================== */

void sanitize_goal_name(const char *src, char *dst, size_t dst_size) {
    size_t j = 0;
    for (size_t i = 0; src[i] != '\0' && j + 1 < dst_size; i++) {
        char c = src[i];
        if (c == '|' || c == '\r' || c == '\n') c = ' ';
        dst[j++] = c;
    }
    dst[j] = '\0';
}

void normalize_mode(char *mode, size_t size) {
    if (strncmp(mode, "discipline", 10) == 0) snprintf(mode, size, "discipline");
    else snprintf(mode, size, "chill");
}

int is_discipline(const PlanState *st) {
    return strcmp(st->mode, "discipline") == 0;
}

/* ===================================================================
 * Crash-safe file writes: write "<name>.tmp", then swap it over the real
 * file in one step. A crash mid-write leaves the old file intact instead
 * of an empty one. (Plain rename() fails on Windows if the target exists.)
 * =================================================================== */

FILE *begin_atomic_write(const char *filename, char *tmp_name, size_t tmp_size) {
    snprintf(tmp_name, tmp_size, "%s.tmp", filename);
    return fopen(tmp_name, "w");
}

int commit_atomic_write(FILE *f, const char *tmp_name, const char *filename) {
    int ok = (fflush(f) == 0) && !ferror(f);
    if (fclose(f) != 0) ok = 0;
    if (ok && MoveFileExA(tmp_name, filename, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) return 1;
    remove(tmp_name);
    return 0;
}

void write_history_row(FILE *f, const HistoryRow *r) {
    fprintf(f, "%s|%.2f|%.2f|%.2f|%d\n", r->date, r->spent, r->limit, r->saved, r->overspent);
}

void append_history(const HistoryRow *r) {
    FILE *f = fopen("history.txt", "a");
    if (f) {
        write_history_row(f, r);
        fclose(f);
    }
}

/* Replaces the whole history in one step (used by /import and /setup). */
int replace_history(const HistoryRow *rows, int n) {
    char tmp[64];
    FILE *f = begin_atomic_write("history.txt", tmp, sizeof(tmp));
    if (!f) return 0;
    for (int i = 0; i < n; i++) write_history_row(f, &rows[i]);
    return commit_atomic_write(f, tmp, "history.txt");
}

void reverse_rows(HistoryRow *rows, int lo, int hi) {
    while (lo < hi) {
        HistoryRow t = rows[lo];
        rows[lo++] = rows[hi];
        rows[hi--] = t;
    }
}

/* Loads the most recent `max_rows` days (oldest first). If the file is longer,
 * the oldest rows are dropped, so streaks and EMA always see the latest days. */
int load_history(HistoryRow *rows, int max_rows) {
    FILE *f = fopen("history.txt", "r");
    if (!f) return 0;
    char line[256];
    long total = 0;
    HistoryRow r;
    while (fgets(line, sizeof(line), f)) {
        if (sscanf(line, "%31[^|]|%lf|%lf|%lf|%d", r.date, &r.spent, &r.limit, &r.saved, &r.overspent) == 5) {
            rows[total % max_rows] = r;
            total++;
        }
    }
    fclose(f);
    if (total <= max_rows) return (int)total;
    /* Ring buffer wrapped: rotate so the oldest kept row is first. */
    int start = (int)(total % max_rows);
    reverse_rows(rows, 0, start - 1);
    reverse_rows(rows, start, max_rows - 1);
    reverse_rows(rows, 0, max_rows - 1);
    return max_rows;
}

static HistoryRow g_history[MAX_HISTORY];

void send_response_status(SOCKET client_socket, const char *status_line, const char *content_type, const char *body) {
    char header[512];
    snprintf(header, sizeof(header),
             "HTTP/1.1 %s\r\n"
             "Content-Type: %s; charset=UTF-8\r\n"
             "Content-Length: %zu\r\n"
             "Cache-Control: no-store\r\n"
             "Connection: close\r\n\r\n",
             status_line, content_type, strlen(body));
    send(client_socket, header, (int)strlen(header), 0);
    send(client_socket, body, (int)strlen(body), 0);
}

void send_response(SOCKET client_socket, const char *content_type, const char *body) {
    send_response_status(client_socket, "200 OK", content_type, body);
}

char *read_file(const char *filename) {
    FILE *f = fopen(filename, "rb");
    if (!f) return _strdup("");
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (len < 0) len = 0;
    char *data = (char *)malloc((size_t)len + 1);
    if (!data) {
        fclose(f);
        return _strdup("");
    }
    size_t got = fread(data, 1, (size_t)len, f);
    data[got] = '\0';
    fclose(f);
    return data;
}

/* Sends a whitelisted page file byte for byte, so binary files (the font)
 * survive: the strlen()-based send_response() would cut them at the first 0 byte. */
void send_static_file(SOCKET client_socket, const char *filename, const char *content_type) {
    FILE *f = fopen(filename, "rb");
    if (!f) {
        send_response_status(client_socket, "404 Not Found", "text/plain", "NOT_FOUND");
        return;
    }
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (len < 0) len = 0;
    char header[512];
    int is_text = strncmp(content_type, "text/", 5) == 0 || strstr(content_type, "javascript") ||
                  strstr(content_type, "json") || strstr(content_type, "svg");
    snprintf(header, sizeof(header),
             "HTTP/1.1 200 OK\r\n"
             "Content-Type: %s%s\r\n"
             "Content-Length: %ld\r\n"
             "Cache-Control: no-store\r\n"
             "Connection: close\r\n\r\n",
             content_type, is_text ? "; charset=UTF-8" : "", len);
    send(client_socket, header, (int)strlen(header), 0);
    char chunk[16384];
    size_t got;
    while ((got = fread(chunk, 1, sizeof(chunk), f)) > 0) {
        size_t off = 0;
        while (off < got) {
            int sent = send(client_socket, chunk + off, (int)(got - off), 0);
            if (sent <= 0) { fclose(f); return; }
            off += (size_t)sent;
        }
    }
    fclose(f);
}

/* Copies the value of header `name` (case-insensitive) into out.
 * Returns 1 if found. Only looks inside the header block. */
int get_header(const char *req, const char *name, char *out, size_t out_size) {
    const char *end = strstr(req, "\r\n\r\n");
    size_t name_len = strlen(name);
    const char *p = strstr(req, "\r\n");
    while (p && (!end || p < end)) {
        p += 2;
        if (_strnicmp(p, name, name_len) == 0 && p[name_len] == ':') {
            const char *v = p + name_len + 1;
            while (*v == ' ' || *v == '\t') v++;
            size_t n = strcspn(v, "\r\n");
            if (n >= out_size) n = out_size - 1;
            memcpy(out, v, n);
            out[n] = '\0';
            return 1;
        }
        p = strstr(p, "\r\n");
    }
    return 0;
}

/* Blocks other websites (CSRF) and DNS-rebinding: the Host must be this server,
 * and a browser-sent Origin, when present, must be this server too. */
int is_trusted_request(const char *req) {
    char host[128], origin[160], expect[160];
    if (!get_header(req, "Host", host, sizeof(host))) return 0;
    snprintf(expect, sizeof(expect), "localhost:%d", PORT);
    int host_ok = (_stricmp(host, expect) == 0);
    snprintf(expect, sizeof(expect), "127.0.0.1:%d", PORT);
    host_ok = host_ok || (_stricmp(host, expect) == 0);
    if (!host_ok) return 0;
    if (!get_header(req, "Origin", origin, sizeof(origin))) return 1;
    snprintf(expect, sizeof(expect), "http://%s", host);
    return _stricmp(origin, expect) == 0;
}

/* Returns bytes read, or -1 if the body is larger than the buffer. */
int receive_full_request(SOCKET client_socket, char *buffer, int max_size) {
    int total = 0;
    char *header_end = NULL;

    while (total < max_size - 1) {
        int bytes = recv(client_socket, buffer + total, max_size - 1 - total, 0);
        if (bytes <= 0) break;
        total += bytes;
        buffer[total] = '\0';
        header_end = strstr(buffer, "\r\n\r\n");
        if (header_end) break;
    }
    if (!header_end) return total;

    int content_length = 0;
    char cl[32];
    if (get_header(buffer, "Content-Length", cl, sizeof(cl))) content_length = atoi(cl);
    if (content_length < 0) content_length = 0;

    int header_bytes = (int)((header_end + 4) - buffer);
    if (content_length > max_size - 1 - header_bytes) return -1;

    int body_received = total - header_bytes;
    while (body_received < content_length && total < max_size - 1) {
        int bytes = recv(client_socket, buffer + total, max_size - 1 - total, 0);
        if (bytes <= 0) break;
        total += bytes;
        body_received += bytes;
        buffer[total] = '\0';
    }
    return total;
}

/* ===================================================================
 * State files
 * =================================================================== */

int load_state(PlanState *st) {
    memset(st, 0, sizeof(PlanState));
    strcpy(st->mode, "chill");
    st->save_pct = MIN_SAVE_PCT;

    FILE *fp = fopen("plan.txt", "r");
    if (!fp) return 0;

    char line[2048];
    if (!fgets(line, sizeof(line), fp)) {
        fclose(fp);
        return 0;
    }
    fclose(fp);

    /* Split on '|' (fields are never empty). 0-6 = state, 7-20 = computed,
     * 21-23 = amortization state (missing in old files), 24-30 = computed,
     * 31 = today's expense list ("-" when empty), 32 = computed. */
    char *fields[40];
    int nf = 0;
    char *sp = NULL;
    char *tok = strtok_s(line, "|\r\n", &sp);
    while (tok && nf < 40) {
        fields[nf++] = tok;
        tok = strtok_s(NULL, "|\r\n", &sp);
    }
    if (nf < 7) return 0;

    snprintf(st->mode, sizeof(st->mode), "%s", fields[0]);
    normalize_mode(st->mode, sizeof(st->mode));
    st->balance = atof(fields[1]);
    st->monthly_income = atof(fields[2]);
    st->save_pct = atof(fields[3]);
    snprintf(st->current_date, sizeof(st->current_date), "%s", fields[4]);
    st->spent_today = atof(fields[5]);
    st->days_passed = atoi(fields[6]);
    st->base_save_pct = (nf > 21) ? atof(fields[21]) : st->save_pct;
    st->amort_debt = (nf > 22) ? atof(fields[22]) : 0.0;
    st->amort_days_left = (nf > 23) ? atoi(fields[23]) : 0;
    if (nf > 31 && strcmp(fields[31], "-") != 0) {
        char *lsp = NULL;
        char *v = strtok_s(fields[31], ",", &lsp);
        while (v && st->today_spend_count < MAX_TODAY_SPENDS) {
            double x = atof(v);
            if (isfinite(x) && x > 0.0) st->today_spends[st->today_spend_count++] = x;
            v = strtok_s(NULL, ",", &lsp);
        }
    }

    if (!is_valid_iso_date(st->current_date)) return 0;
    if (!isfinite(st->save_pct) || st->save_pct < MIN_SAVE_PCT) st->save_pct = MIN_SAVE_PCT;
    if (st->save_pct > 100.0) st->save_pct = 100.0;
    if (!isfinite(st->base_save_pct) || st->base_save_pct < MIN_SAVE_PCT) st->base_save_pct = MIN_SAVE_PCT;
    if (st->base_save_pct > 100.0) st->base_save_pct = 100.0;
    if (!isfinite(st->amort_debt) || st->amort_debt < 0.0) st->amort_debt = 0.0;
    if (st->amort_days_left < 0) st->amort_days_left = 0;

    FILE *fg = fopen("goals.txt", "r");
    if (fg) {
        while (st->goal_count < MAX_GOALS && fgets(line, sizeof(line), fg)) {
            Goal *g = &st->goals[st->goal_count];
            char *gsp = NULL;
            char *t_name = strtok_s(line, "|", &gsp);
            char *t_price = strtok_s(NULL, "|", &gsp);
            char *t_dl = strtok_s(NULL, "|", &gsp);
            char *t_saved = strtok_s(NULL, "|", &gsp);
            char *t_del = strtok_s(NULL, "|", &gsp);
            char *t_pend = strtok_s(NULL, "|", &gsp);
            char *t_stat = strtok_s(NULL, "|\r\n", &gsp);
            char *t_late = strtok_s(NULL, "|\r\n", &gsp);

            if (t_name && t_price && t_dl && t_saved) {
                sanitize_goal_name(t_name, g->name, sizeof(g->name));
                g->price = atof(t_price);
                snprintf(g->deadline, sizeof(g->deadline), "%s", t_dl);
                g->saved = atof(t_saved);
                g->delayed_days = t_del ? atoi(t_del) : 0;
                g->pending_delay = t_pend ? atoi(t_pend) : 0;
                snprintf(g->status, sizeof(g->status), "%s", t_stat ? t_stat : "ACTIVE");
                g->late_days = t_late ? atoi(t_late) : 0;
                st->goal_count++;
            }
        }
        fclose(fg);
    }
    return 1;
}

long latest_deadline_days(const PlanState *st, long from) {
    long max_dl = from;
    for (int i = 0; i < st->goal_count; i++) {
        long dl = date_to_days(st->goals[i].deadline);
        if (dl > max_dl) max_dl = dl;
    }
    return max_dl;
}

/* ===================================================================
 * Forward day-by-day simulator (shared by the plan checks and Monte Carlo)
 * =================================================================== */

typedef struct {
    double ratio_mean;          // spend / allowance, from history
    double ratio_sd;
    double first_day_min_spend; // today's spending already logged
} SpendNoise;

/* Standard normal sample from C's rand() (Box-Muller). */
double gauss_rand(void) {
    double u1 = ((double)rand() + 1.0) / ((double)RAND_MAX + 2.0);
    double u2 = ((double)rand() + 1.0) / ((double)RAND_MAX + 2.0);
    return sqrt(-2.0 * log(u1)) * cos(2.0 * PI_CONST * u2);
}

/* Simulates every day from `start` to the last deadline.
 * noise == NULL: the user spends exactly the allowance each day (plan check).
 * noise != NULL: each day's spend is allowance * N(mean, sd)   (Monte Carlo).
 * Returns 1 when every goal is funded by its deadline; on_time (optional)
 * receives the per-goal result. funded_on (optional) receives, per goal, the
 * day (counted from start) it became fully saved, or -1 if not by the last
 * deadline (only complete when on_time is also given: without it the run
 * stops at the first missed deadline). */
/* Monte Carlo fan chart: when set, simulate_plan() writes the total saved
 * (all goals) at the end of each simulated day into g_sim_track[cur - start],
 * for up to g_sim_track_len days. Only write_insights() turns it on. */
static double *g_sim_track = NULL;
static long g_sim_track_len = 0;

int simulate_plan(const PlanState *st, long start, double bal, const double *start_saved,
                  const long *deadlines, double save_pct, double debt, int debt_days,
                  long ease_end, double ease_pct, const SpendNoise *noise, int *on_time,
                  int *funded_on) {
    int n = st->goal_count;
    if (n == 0) return 1;

    double saved[MAX_GOALS];
    int ok[MAX_GOALS];
    long max_dl = start;
    for (int i = 0; i < n; i++) {
        saved[i] = start_saved[i];
        ok[i] = 1;
        if (funded_on) funded_on[i] = (saved[i] + 0.005 >= st->goals[i].price) ? 0 : -1;
        if (deadlines[i] > max_dl) max_dl = deadlines[i];
        if (deadlines[i] <= start && saved[i] + 0.005 < st->goals[i].price) {
            ok[i] = 0;
            if (!on_time) return 0;
        }
    }
    int disc = is_discipline(st);
    if (!disc) debt = 0.0;

    for (long cur = start; cur < max_dl; cur++) {
        double pool = daily_pool_on(bal, st->monthly_income, cur, max_dl);
        double lockable = (bal < pool) ? ((bal > 0.0) ? bal : 0.0) : pool;
        double pct = (cur < ease_end) ? ease_pct : save_pct;
        double plan_cap = lockable * ((100.0 - pct) / 100.0) * weekday_weight(cur);
        double cap = plan_cap;
        if (debt > 0.005) cap -= amortized_installment(plan_cap, debt, debt_days);

        double spend = cap;
        if (noise) {
            double ratio = noise->ratio_mean;
            if (noise->ratio_sd > 0.0) ratio += noise->ratio_sd * gauss_rand();
            if (ratio < 0.0) ratio = 0.0;
            spend = cap * ratio;
            if (cur == start && spend < noise->first_day_min_spend) spend = noise->first_day_min_spend;
        }
        /* Same payback bookkeeping as close_day(), so Monte Carlo timelines in
         * Discipline mode also spread their random overspends over 7 days. */
        if (disc) {
            debt += spend - plan_cap;
            if (debt <= 0.005) { debt = 0.0; debt_days = 0; }
            else if (spend > plan_cap + 0.005) debt_days = AMORT_WINDOW_DAYS;
            else debt_days = (debt_days > 1) ? debt_days - 1 : 1;
        }

        double rem_save = lockable - spend;
        if (rem_save < 0.0) rem_save = 0.0;
        double to_lock = rem_save;
        for (int i = 0; i < n; i++) {
            double need = st->goals[i].price - saved[i];
            if (need > 0.0 && rem_save > 0.0) {
                double add = (rem_save >= need) ? need : rem_save;
                saved[i] += add;
                rem_save -= add;
                if (funded_on && funded_on[i] < 0 && saved[i] + 0.005 >= st->goals[i].price)
                    funded_on[i] = (int)(cur - start);
            }
        }
        bal -= spend + (to_lock - rem_save);
        if (bal < 0.0 && bal > -0.005) bal = 0.0;
        if (g_sim_track && cur - start < g_sim_track_len) {
            double total = 0.0;
            for (int i = 0; i < n; i++) total += saved[i];
            g_sim_track[cur - start] = total;
        }

        long next = cur + 1;
        if (st->monthly_income > 0.0 && next < max_dl && is_month_end_days(next)) {
            bal += st->monthly_income;
        }
        for (int i = 0; i < n; i++) {
            if (ok[i] && deadlines[i] == next && saved[i] + 0.005 < st->goals[i].price) {
                ok[i] = 0;
                if (!on_time) return 0;
            }
        }
    }

    int all_ok = 1;
    for (int i = 0; i < n; i++) {
        if (saved[i] + 0.005 < st->goals[i].price) ok[i] = 0;
        if (!ok[i]) all_ok = 0;
        if (on_time) on_time[i] = ok[i];
    }
    return all_ok;
}

int can_fund_goals_on_schedule(const PlanState *st, long start, double bal,
                               const double *saved, const long *deadlines, double save_pct) {
    return simulate_plan(st, start, bal, saved, deadlines, save_pct,
                         st->amort_debt, st->amort_days_left, 0, 0.0, NULL, NULL, NULL);
}

/* Smallest split for today's pre-payday window that still keeps every deadline
 * (normal split after payday) even if the user overspends by 20% every day.
 * Returns save_pct when there is no window, during a Discipline recovery
 * (payback running or split raised), or when nothing can be eased.
 * Requirement and delay searches ignore the ease, so easing only ever
 * spends slack the plan provably has.
 * The stress test always runs as Chill: in Discipline the simulated payback
 * would cancel the 20% overspend it is meant to absorb, and the stricter
 * mode would get the bigger pre-payday allowance. */
double find_eased_save_pct(const PlanState *st, long today, long ease_end) {
    if (today >= ease_end || st->goal_count == 0) return st->save_pct;
    if (st->amort_debt > 0.005 || st->save_pct > st->base_save_pct + 0.05) return st->save_pct;
    SpendNoise stress;
    stress.ratio_mean = EASE_STRESS_RATIO;
    stress.ratio_sd = 0.0;
    stress.first_day_min_spend = st->spent_today;
    double saved[MAX_GOALS];
    long dls[MAX_GOALS];
    for (int i = 0; i < st->goal_count; i++) {
        saved[i] = st->goals[i].saved;
        dls[i] = date_to_days(st->goals[i].deadline);
    }
    PlanState as_chill = *st;
    snprintf(as_chill.mode, sizeof(as_chill.mode), "chill");
    for (int pct = 0; pct < (int)st->save_pct; pct++) {
        if (simulate_plan(&as_chill, today, st->balance, saved, dls, st->save_pct,
                          st->amort_debt, st->amort_days_left, ease_end, (double)pct, &stress, NULL, NULL))
            return (double)pct;
    }
    return st->save_pct;
}

int find_required_save_pct(const PlanState *st, long start, double bal,
                           const double *saved, const long *deadlines) {
    for (int pct = (int)MIN_SAVE_PCT; pct <= 100; pct++) {
        if (can_fund_goals_on_schedule(st, start, bal, saved, deadlines, (double)pct)) return pct;
    }
    return 999;
}

int find_minimum_delay_days(const PlanState *st, long start, double bal,
                            const double *saved, const long *base_deadlines, double save_pct) {
    long shifted[MAX_GOALS];
    for (int delay = 0; delay <= 730; delay++) {
        for (int i = 0; i < st->goal_count; i++) {
            int funded = (saved[i] + 0.005 >= st->goals[i].price);
            shifted[i] = funded ? base_deadlines[i] : base_deadlines[i] + delay;
        }
        if (can_fund_goals_on_schedule(st, start, bal, saved, shifted, save_pct)) return delay;
    }
    return -1;
}

void collect_goal_arrays(const PlanState *st, double *saved, long *deadlines) {
    for (int i = 0; i < st->goal_count; i++) {
        saved[i] = st->goals[i].saved;
        deadlines[i] = date_to_days(st->goals[i].deadline);
    }
}

int is_secondary_goal_safe_to_buy_now(const PlanState *st, int goal_idx, double avail_balance) {
    if (goal_idx <= 0 || goal_idx >= st->goal_count) return 0;
    if (st->goals[goal_idx].saved + 0.005 < st->goals[goal_idx].price) return 0;
    if (avail_balance < -0.005) return 0;
    double saved[MAX_GOALS];
    long dls[MAX_GOALS];
    collect_goal_arrays(st, saved, dls);
    return can_fund_goals_on_schedule(st, date_to_days(st->current_date), avail_balance, saved, dls, st->save_pct);
}

void shift_unfunded_deadlines(PlanState *st, int delay) {
    if (delay <= 0) return;
    for (int i = 0; i < st->goal_count; i++) {
        Goal *g = &st->goals[i];
        if (g->saved + 0.005 < g->price) {
            char shifted[32];
            add_days_to_date(g->deadline, delay, shifted, sizeof(shifted));
            snprintf(g->deadline, sizeof(g->deadline), "%s", shifted);
            g->delayed_days += delay;
        }
    }
}

/* Made for lazy users: a goal that missed its date (deadline reached, still short
 * of its price) is not left stuck in the past. Its deadline moves to the earliest
 * date it can still be funded at the current split; the other goals keep theirs.
 * If no date within LATE_SEARCH_DAYS works (e.g. no salary and not enough cash),
 * it moves one day ahead so the plan keeps running, and the search repeats
 * tomorrow. Returns how many goals were moved. */
int extend_late_goals(PlanState *st, long today) {
    double saved[MAX_GOALS];
    long dls[MAX_GOALS];
    int late[MAX_GOALS] = {0};
    int moved = 0;
    collect_goal_arrays(st, saved, dls);
    for (int i = 0; i < st->goal_count; i++) {
        if (saved[i] + 0.005 < st->goals[i].price && dls[i] <= today) {
            late[i] = 1;
            moved++;
        }
    }
    if (!moved) return 0;

    int found = 1;
    for (int d = 1; d <= LATE_SEARCH_DAYS; d++) {
        long try_dls[MAX_GOALS];
        int on_time[MAX_GOALS];
        for (int i = 0; i < st->goal_count; i++) try_dls[i] = late[i] ? today + d : dls[i];
        simulate_plan(st, today, st->balance, saved, try_dls, st->save_pct,
                      st->amort_debt, st->amort_days_left, 0, 0.0, NULL, on_time, NULL);
        int ok = 1;
        for (int i = 0; i < st->goal_count; i++) if (late[i] && !on_time[i]) ok = 0;
        if (ok) { found = d; break; }
    }
    for (int i = 0; i < st->goal_count; i++) {
        if (!late[i]) continue;
        int shift = (int)(today + found - dls[i]);
        days_to_date(today + found, st->goals[i].deadline, sizeof(st->goals[i].deadline));
        st->goals[i].delayed_days += shift;
        st->goals[i].late_days += shift;
    }
    return moved;
}

/* Today's date in Thailand, whatever timezone the PC is set to. */
void bangkok_today(char *out, size_t out_size) {
    time_t now = time(NULL) + TZ_OFFSET_SECONDS;
    struct tm *t = gmtime(&now);
    snprintf(out, out_size, "%04d-%02d-%02d", t->tm_year + 1900, t->tm_mon + 1, t->tm_mday);
}

/* ===================================================================
 * Streaks + no-spend bonus (derived from history.txt)
 * =================================================================== */

StreakInfo compute_streaks(const HistoryRow *rows, int n, const char *current_date) {
    StreakInfo s;
    memset(&s, 0, sizeof(s));
    s.history_days = n;
    int run = 0;
    for (int i = 0; i < n; i++) {
        if (rows[i].overspent) run = 0;
        else run++;
        if (run > s.best_streak) s.best_streak = run;
        if (rows[i].spent < 0.005) s.no_spend_days++;
    }
    s.streak = run;
    if (n > 0) {
        char yesterday[32];
        add_days_to_date(current_date, -1, yesterday, sizeof(yesterday));
        s.yesterday_no_spend = (strcmp(rows[n - 1].date, yesterday) == 0 && rows[n - 1].spent < 0.005);
    }
    return s;
}

/* ===================================================================
 * Closing a day. Used for real by /newday and on a copy for the preview,
 * so the preview always matches what will actually happen.
 * =================================================================== */

typedef struct {
    int overspent;
    double saved_today;
    int delay_applied;
    int late_moved;
} DayOutcome;

DayOutcome close_day(PlanState *st, const DailyMetrics *m) {
    DayOutcome out;
    memset(&out, 0, sizeof(out));
    out.overspent = (st->spent_today > m->eff_cap + 0.005);

    double lockable = (st->balance < m->daily_100) ? ((st->balance > 0.0) ? st->balance : 0.0) : m->daily_100;
    double available = lockable - st->spent_today;
    if (available < 0.0) available = 0.0;

    double rem = available;
    for (int i = 0; i < st->goal_count; i++) {
        double need = st->goals[i].price - st->goals[i].saved;
        if (need > 0.0 && rem > 0.0) {
            double add = (rem >= need) ? need : rem;
            st->goals[i].saved += add;
            rem -= add;
        }
    }
    out.saved_today = available - rem;
    st->balance -= (st->spent_today + out.saved_today);
    if (!out.overspent && st->balance < 0.0 && st->balance > -0.005) st->balance = 0.0;

    /* Amortization bookkeeping: debt grows by spending above the normal allowance
     * (plan_cap) and shrinks by spending below it. Only NEW debt restarts the
     * 7-day window, so it is spread out too. Going over the reduced payback
     * allowance but staying under plan_cap still shrinks the debt: no restart. */
    if (is_discipline(st)) {
        st->amort_debt += st->spent_today - m->plan_cap;
        if (st->amort_debt <= 0.005) {
            st->amort_debt = 0.0;
            st->amort_days_left = 0;
        } else if (st->spent_today > m->plan_cap + 0.005) {
            st->amort_days_left = AMORT_WINDOW_DAYS;
        } else {
            st->amort_days_left = (st->amort_days_left > 1) ? st->amort_days_left - 1 : 1;
        }
    } else {
        st->amort_debt = 0.0;
        st->amort_days_left = 0;
    }

    long today = date_to_days(st->current_date);
    long tomorrow = today + 1;
    long max_dl = latest_deadline_days(st, today);
    days_to_date(tomorrow, st->current_date, sizeof(st->current_date));
    st->days_passed += 1;
    st->spent_today = 0.0;
    st->today_spend_count = 0;

    if (st->monthly_income > 0.0 && tomorrow < max_dl && is_month_end_days(tomorrow)) {
        st->balance += st->monthly_income;
    }
    if (st->amort_days_left > 0 && max_dl - tomorrow > 0 && st->amort_days_left > max_dl - tomorrow) {
        st->amort_days_left = (int)(max_dl - tomorrow);
    }

    double saved[MAX_GOALS];
    long dls[MAX_GOALS];
    collect_goal_arrays(st, saved, dls);

    if (is_discipline(st)) {
        /* Keep deadlines: use the smallest split that still works with the payback
         * plan, never below the user's own split. Relaxes back once recovered. */
        int req = find_required_save_pct(st, tomorrow, st->balance, saved, dls);
        if (req <= 100) {
            double target = (req > st->base_save_pct) ? (double)req : st->base_save_pct;
            if (out.overspent || target < st->save_pct) st->save_pct = target;
        } else if (out.overspent) {
            st->save_pct = 100.0;
            int d = find_minimum_delay_days(st, tomorrow, st->balance, saved, dls, 100.0);
            if (d > 0) {
                shift_unfunded_deadlines(st, d);
                out.delay_applied = d;
            }
        }
    } else if (out.overspent) {
        int d = find_minimum_delay_days(st, tomorrow, st->balance, saved, dls, st->save_pct);
        if (d > 0) {
            shift_unfunded_deadlines(st, d);
            out.delay_applied = d;
        }
    }
    out.late_moved = extend_late_goals(st, tomorrow);
    return out;
}

/* ===================================================================
 * Today's numbers
 * =================================================================== */

void compute_daily_metrics(const PlanState *st, const StreakInfo *streaks, DailyMetrics *m, int with_preview) {
    memset(m, 0, sizeof(*m));
    long today = date_to_days(st->current_date);
    long max_dl = latest_deadline_days(st, today);

    m->days_left = (int)(max_dl - today);
    m->paydays_left = (m->days_left > 0) ? count_paydays_between(today, max_dl) : 0;
    m->days_to_payday = (m->days_left > 0 && st->monthly_income > 0.0) ? days_to_next_payday(today, max_dl) : 0;

    double proj_cash = st->balance + st->monthly_income * (double)m->paydays_left;

    m->daily_100 = daily_pool_on(st->balance, st->monthly_income, today, max_dl);
    m->today_save_pct = find_eased_save_pct(st, today, ease_window_end(st, max_dl));
    m->daily_spend = m->daily_100 * ((100.0 - m->today_save_pct) / 100.0);
    m->weekday_weight = weekday_weight(today);

    double weighted = m->daily_spend * m->weekday_weight;
    if (streaks && streaks->yesterday_no_spend && st->amort_debt <= 0.005) {
        m->bonus = weighted * NO_SPEND_BONUS_RATIO;
    }
    m->plan_cap = weighted + m->bonus;
    if (is_discipline(st)) {
        m->installment = amortized_installment(m->plan_cap, st->amort_debt, st->amort_days_left);
    }
    m->eff_cap = m->plan_cap - m->installment;
    if (m->days_left > 0 && st->balance < m->eff_cap - 0.005) {
        m->eff_cap = (st->balance > 0.0) ? st->balance : 0.0;
    }
    double lockable = (st->balance < m->daily_100) ? ((st->balance > 0.0) ? st->balance : 0.0) : m->daily_100;
    m->daily_save = lockable - m->eff_cap;
    if (m->daily_save < 0.0) m->daily_save = 0.0;

    double saved[MAX_GOALS];
    long dls[MAX_GOALS];
    collect_goal_arrays(st, saved, dls);

    int all_funded = (st->goal_count > 0);
    int all_ready_to_buy = (st->goal_count > 0);
    double total_goal_needed = 0.0;
    for (int i = 0; i < st->goal_count; i++) {
        if (saved[i] + 0.005 < st->goals[i].price) {
            all_funded = 0;
            all_ready_to_buy = 0;
            total_goal_needed += st->goals[i].price - saved[i];
        } else if (today < dls[i]) {
            all_ready_to_buy = 0;
        }
    }

    m->spend_cushion = (proj_cash - st->spent_today) - total_goal_needed;
    m->req_save_pct = find_required_save_pct(st, today, st->balance, saved, dls);
    m->preview_disc_pct = (int)ceil(st->save_pct);
    m->preview_debt = st->amort_debt;
    m->preview_amort_days = st->amort_days_left;

    if (with_preview && m->days_left > 0 && st->goal_count > 0) {
        PlanState tmp = *st;
        DayOutcome o = close_day(&tmp, m);
        m->pending_delay = o.delay_applied;
        m->preview_disc_pct = (int)ceil(tmp.save_pct);
        m->preview_debt = tmp.amort_debt;
        m->preview_amort_days = tmp.amort_days_left;
        m->preview_late_goals = o.late_moved;
    }

    const char *status = "ON_TRACK";
    if (st->goal_count == 0) status = "NO_GOALS";
    else if (all_ready_to_buy) status = "ALL_GOALS_FUNDED";
    else if (all_funded) status = "WAITING_DEADLINE";
    else if (m->days_left == 0) status = "DEADLINE_PASSED";
    else if (m->spend_cushion < -0.005) status = "CANT_AFFORD";
    else if (st->spent_today > m->eff_cap + 0.005)
        status = (st->balance - st->spent_today < -0.005) ? "PRE_PAYDAY_DEFICIT" : "OVERSPENT_TODAY";
    else if (st->balance < -0.005) status = "PRE_PAYDAY_DEFICIT";
    else if (m->eff_cap <= 0.005) status = "ZERO_SPEND_RECOVERY";
    else if (m->req_save_pct > (int)ceil(st->save_pct)) status = "SPLIT_TOO_LOW";
    else if (m->days_to_payday > 0) status = "PRE_PAYDAY_SURVIVAL";
    snprintf(m->status, sizeof(m->status), "%s", status);
}

/* ===================================================================
 * Ask Before You Buy (proposal features B + D)
 * "What happens if I buy this today?" Both ways the day could close (bought
 * vs not bought) run through the real close_day() on COPIES of the plan, so
 * the answer matches what Next Day would actually do and nothing is saved.
 * =================================================================== */

typedef struct {
    int overspent;              // the purchase takes today over its allowance
    int delay;                  // deadline delay Chill/Discipline would apply
    int still_ok;               // every deadline still reachable after buying
    double save_pct;            // tomorrow's split after buying
    double debt;                // payback debt after buying (Discipline)
    int debt_days;
    double tomorrow_cap;        // tomorrow's allowance if bought
    double base_tomorrow_cap;   // tomorrow's allowance if not bought
    double base_debt;           // payback debt if not bought
    int debt_clear_days;        // days until the payback is done if bought (-1: longer than the search)
    int base_debt_clear_days;   // ... if not bought
    int goal_shift[MAX_GOALS];  // days each goal's deadline moves because of the buy
    int goal_ok[MAX_GOALS];     // goal still fully saved for by its (new) date
    char goal_deadline[MAX_GOALS][32];
} WhatIfPath;

/* Closes a copy of the day and returns tomorrow's allowance. */
static double close_copy_and_get_tomorrow_cap(PlanState *st, const StreakInfo *today_streaks, DayOutcome *out) {
    DailyMetrics m;
    compute_daily_metrics(st, today_streaks, &m, 0);
    int no_spend_today = (st->spent_today < 0.005);
    *out = close_day(st, &m);
    StreakInfo tomorrow_streaks;
    memset(&tomorrow_streaks, 0, sizeof(tomorrow_streaks));
    tomorrow_streaks.yesterday_no_spend = no_spend_today;  /* the only field the metrics read */
    DailyMetrics next;
    compute_daily_metrics(st, &tomorrow_streaks, &next, 0);
    return next.eff_cap;
}

/* Days until the Discipline payback is gone if the user spends exactly each
 * day's allowance from now on. Runs on its own copy. -1 if longer than max_days. */
static int days_to_clear_debt(PlanState st, int max_days) {
    for (int d = 0; d <= max_days; d++) {
        if (st.amort_debt <= 0.005) return d;
        DailyMetrics m;
        compute_daily_metrics(&st, NULL, &m, 0);
        if (m.days_left <= 0) break;
        st.spent_today = m.eff_cap;
        close_day(&st, &m);
    }
    return -1;
}

void whatif_path(const PlanState *cur, const StreakInfo *streaks, const char *mode,
                 double price, WhatIfPath *w) {
    memset(w, 0, sizeof(*w));
    PlanState base = *cur;
    if (strcmp(base.mode, mode) != 0) {          /* same reset as POST /setmode */
        snprintf(base.mode, sizeof(base.mode), "%s", mode);
        base.amort_debt = 0.0;
        base.amort_days_left = 0;
        base.save_pct = base.base_save_pct;
    }
    PlanState buy = base;
    buy.spent_today += price;

    DayOutcome ob, o;
    w->base_tomorrow_cap = close_copy_and_get_tomorrow_cap(&base, streaks, &ob);
    w->tomorrow_cap = close_copy_and_get_tomorrow_cap(&buy, streaks, &o);

    w->overspent = o.overspent;
    w->delay = o.delay_applied;
    w->save_pct = buy.save_pct;
    w->debt = buy.amort_debt;
    w->debt_days = buy.amort_days_left;
    w->base_debt = base.amort_debt;
    w->debt_clear_days = days_to_clear_debt(buy, 90);
    w->base_debt_clear_days = days_to_clear_debt(base, 90);
    for (int i = 0; i < buy.goal_count; i++) {
        snprintf(w->goal_deadline[i], sizeof(w->goal_deadline[i]), "%s", buy.goals[i].deadline);
        w->goal_shift[i] = (int)(date_to_days(buy.goals[i].deadline) - date_to_days(base.goals[i].deadline));
    }
    double saved[MAX_GOALS];
    long dls[MAX_GOALS];
    collect_goal_arrays(&buy, saved, dls);
    w->still_ok = simulate_plan(&buy, date_to_days(buy.current_date), buy.balance, saved, dls,
                                buy.save_pct, buy.amort_debt, buy.amort_days_left, 0, 0.0,
                                NULL, w->goal_ok, NULL);
}

/* Writes the answer as key=value lines (same style as insights.txt). */
void format_whatif(const PlanState *st, const StreakInfo *streaks, double price, char *out, size_t size) {
    DailyMetrics m;
    compute_daily_metrics(st, streaks, &m, 0);
    double left_today = m.eff_cap - st->spent_today;
    double cash_left = st->balance - st->spent_today;
    size_t off = 0;
#define WF(...) do { if (off < size) off += (size_t)snprintf(out + off, size - off, __VA_ARGS__); } while (0)
    WF("price=%.2f\n", price);
    WF("mode=%s\n", st->mode);
    WF("left_today=%.2f\n", left_today);
    WF("fits_today=%d\n", price <= left_today + 0.005);
    WF("cash_left=%.2f\n", cash_left);
    WF("over_cash=%d\n", price > cash_left + 0.005);
    WF("goal_count=%d\n", st->goal_count);
    const char *modes[2] = { "chill", "discipline" };
    for (int k = 0; k < 2; k++) {
        WhatIfPath w;
        whatif_path(st, streaks, modes[k], price, &w);
        WF("%s_overspent=%d\n", modes[k], w.overspent);
        WF("%s_delay=%d\n", modes[k], w.delay);
        WF("%s_still_ok=%d\n", modes[k], w.still_ok);
        WF("%s_save_pct=%.1f\n", modes[k], w.save_pct);
        WF("%s_debt=%.2f\n", modes[k], w.debt);
        WF("%s_debt_days=%d\n", modes[k], w.debt_days);
        WF("%s_base_debt=%.2f\n", modes[k], w.base_debt);
        WF("%s_debt_clear_days=%d\n", modes[k], w.debt_clear_days);
        WF("%s_base_debt_clear_days=%d\n", modes[k], w.base_debt_clear_days);
        WF("%s_tomorrow_cap=%.2f\n", modes[k], w.tomorrow_cap);
        WF("%s_base_tomorrow_cap=%.2f\n", modes[k], w.base_tomorrow_cap);
        for (int i = 0; i < st->goal_count; i++) {
            WF("%s_goal%d_shift=%d\n", modes[k], i + 1, w.goal_shift[i]);
            WF("%s_goal%d_deadline=%s\n", modes[k], i + 1, w.goal_deadline[i]);
            WF("%s_goal%d_ok=%d\n", modes[k], i + 1, w.goal_ok[i]);
        }
    }
#undef WF
}

/* ===================================================================
 * Insights: Monte Carlo forecast + EMA / z-score anomaly + streaks
 * =================================================================== */

static int compare_floats(const void *a, const void *b) {
    float x = *(const float *)a, y = *(const float *)b;
    return (x > y) - (x < y);
}

static int compare_ints(const void *a, const void *b) {
    int x = *(const int *)a, y = *(const int *)b;
    return (x > y) - (x < y);
}

void write_insights(const PlanState *st, const DailyMetrics *m, const StreakInfo *s,
                    const HistoryRow *rows, int n) {
    /* ---- [Algo 2] EMA spending velocity + z-score anomaly ---- */
    double a_fast = 2.0 / (EMA_FAST_DAYS + 1.0);
    double a_slow = 2.0 / (EMA_SLOW_DAYS + 1.0);
    double ema_fast = 0.0, ema_slow = 0.0, ew_var = 0.0;
    double z_last = 0.0;
    /* For the spending chart: each history day's z-score and the "usual"
     * baseline it was measured against (the EW mean and sd from the days before). */
    static double z_hist[MAX_HISTORY], base_hist[MAX_HISTORY], sd_hist[MAX_HISTORY];
    for (int i = 0; i < n; i++) {
        double x = rows[i].spent;
        if (i == 0) {
            ema_fast = ema_slow = x;
            z_hist[i] = 0.0; base_hist[i] = x; sd_hist[i] = 0.0;
            continue;
        }
        {
            double sd_prev = fmax(sqrt(ew_var), fmax(0.15 * ema_slow, 5.0));
            z_hist[i] = (x - ema_slow) / sd_prev;
            base_hist[i] = ema_slow;
            sd_hist[i] = sd_prev;
        }
        if (i == n - 1 && i >= ANOMALY_MIN_DAYS) z_last = z_hist[i];
        double diff = x - ema_slow;
        ema_slow += a_slow * diff;
        ew_var = (1.0 - a_slow) * (ew_var + a_slow * diff * diff);
        ema_fast += a_fast * (x - ema_fast);
    }
    double ew_sd = sqrt(ew_var);
    double sd_used = fmax(ew_sd, fmax(0.15 * ema_slow, 5.0));
    double z_today = (n > 0) ? (st->spent_today - ema_slow) / sd_used : 0.0;
    double velocity = (ema_slow > 1.0) ? ema_fast / ema_slow : 0.0;

    const char *anomaly = "NORMAL";
    if (n < ANOMALY_MIN_DAYS) anomaly = "LEARNING";
    else if (z_today >= ANOMALY_Z_THRESHOLD) anomaly = "SPIKE_TODAY";
    else if (z_last >= ANOMALY_Z_THRESHOLD) anomaly = "SPIKE_YESTERDAY";
    else if (velocity >= VELOCITY_ALERT_RATIO) anomaly = "SPEEDING_UP";

    /* ---- [Algo 1] Monte Carlo forecast (1,000 timelines) ---- */
    SpendNoise noise;
    noise.ratio_mean = MC_DEFAULT_RATIO_MEAN;
    noise.ratio_sd = MC_DEFAULT_RATIO_SD;
    noise.first_day_min_spend = st->spent_today;
    int used_rows = 0;
    {
        double sum = 0.0, sum_sq = 0.0;
        for (int i = 0; i < n; i++) {
            if (rows[i].limit > 0.01) {
                double r = rows[i].spent / rows[i].limit;
                sum += r;
                sum_sq += r * r;
                used_rows++;
            }
        }
        if (used_rows >= MC_MIN_HISTORY) {
            noise.ratio_mean = sum / used_rows;
            double var = sum_sq / used_rows - noise.ratio_mean * noise.ratio_mean;
            noise.ratio_sd = (var > 0.0) ? sqrt(var) : 0.0;
        }
    }

    int success_all = 0;
    int success_goal[MAX_GOALS] = {0};
    static int funded_runs[MAX_GOALS][MC_ITERATIONS];  /* day each goal got fully saved, per timeline */
    /* Fan chart: total saved per timeline at MC_PATH_POINTS evenly spaced days. */
    static float mc_paths[MC_ITERATIONS][MC_PATH_POINTS];
    static double day_track[MAX_SIM_TRACK_DAYS];
    int path_points = 0;
    long path_step = 1;
    long path_horizon = 0;
    double start_total = 0.0;
    for (int i = 0; i < st->goal_count; i++) start_total += st->goals[i].saved;
    if (st->goal_count > 0) {
        double saved[MAX_GOALS];
        long dls[MAX_GOALS];
        collect_goal_arrays(st, saved, dls);
        long today = date_to_days(st->current_date);
        long horizon = latest_deadline_days(st, today) - today;   /* simulated days */
        if (horizon > MAX_SIM_TRACK_DAYS) horizon = MAX_SIM_TRACK_DAYS;
        path_horizon = horizon;
        if (horizon > 0) {
            path_step = (horizon + MC_PATH_POINTS - 2) / (MC_PATH_POINTS - 1);
            if (path_step < 1) path_step = 1;
            path_points = (int)(horizon / path_step) + 1;   /* point 0 = today, before any day closes */
            if (horizon % path_step) path_points++;          /* always end on the last day */
            if (path_points > MC_PATH_POINTS) path_points = MC_PATH_POINTS;
        }
        srand(MC_SEED); /* fixed seed: same plan gives the same forecast on every refresh */
        for (int it = 0; it < MC_ITERATIONS; it++) {
            int on_time[MAX_GOALS];
            int funded_on[MAX_GOALS];
            g_sim_track = day_track;
            g_sim_track_len = horizon;
            for (long d = 0; d < horizon; d++) day_track[d] = start_total;
            if (simulate_plan(st, today, st->balance, saved, dls, st->save_pct,
                              st->amort_debt, st->amort_days_left,
                              ease_window_end(st, latest_deadline_days(st, today)), m->today_save_pct,
                              &noise, on_time, funded_on)) {
                success_all++;
            }
            g_sim_track = NULL;
            g_sim_track_len = 0;
            for (int i = 0; i < st->goal_count; i++) {
                success_goal[i] += on_time[i];
                funded_runs[i][it] = funded_on[i];
            }
            for (int k = 0; k < path_points; k++) {
                long d = (long)k * path_step;              /* days closed so far */
                if (d > horizon || k == path_points - 1) d = horizon;
                mc_paths[it][k] = (float)(d == 0 ? start_total : day_track[d - 1]);
            }
        }
    }

    char tmp_name[64];
    FILE *f = begin_atomic_write("insights.txt", tmp_name, sizeof(tmp_name));
    if (!f) return;
    long today = date_to_days(st->current_date);
    fprintf(f, "mc_iterations=%d\n", MC_ITERATIONS);
    fprintf(f, "mc_success_pct=%.1f\n", st->goal_count ? 100.0 * success_all / MC_ITERATIONS : 0.0);
    for (int i = 0; i < st->goal_count; i++) {
        fprintf(f, "mc_goal%d_pct=%.1f\n", i + 1, 100.0 * success_goal[i] / MC_ITERATIONS);
    }
    /* For the forecast chart: by which day (from today) are 5%, 10%, ... 100% of
     * timelines done saving for each goal? -1 = that share never finishes by the
     * last deadline. Sorting puts the -1s first, so they are moved to the end. */
    for (int i = 0; i < st->goal_count; i++) {
        int *runs = funded_runs[i];
        qsort(runs, MC_ITERATIONS, sizeof(int), compare_ints);
        int never = 0;
        while (never < MC_ITERATIONS && runs[never] < 0) never++;
        fprintf(f, "mc_goal%d_deadline_day=%ld\n", i + 1, date_to_days(st->goals[i].deadline) - today);
        fprintf(f, "mc_goal%d_never=%d\n", i + 1, never);
        fprintf(f, "mc_goal%d_cdf=", i + 1);
        for (int q = 1; q <= 20; q++) {
            int k = q * MC_ITERATIONS / 20 - 1;      /* the run at this share, among finishers */
            int day = (k < MC_ITERATIONS - never) ? runs[never + k] : -1;
            fprintf(f, "%s%d", q > 1 ? "," : "", day);
        }
        fprintf(f, "\n");
    }
    /* Fan chart: day offset of each point, then the 5/25/50/75/95th percentile
     * of total saved across the 1,000 timelines, then a few whole timelines. */
    if (path_points > 0) {
        static float column[MC_ITERATIONS];
        fprintf(f, "mc_path_days=");
        for (int k = 0; k < path_points; k++)
            fprintf(f, "%s%ld", k ? "," : "", (k == path_points - 1) ? path_horizon : (long)k * path_step);
        fprintf(f, "\n");
        static const int pcts[5] = {5, 25, 50, 75, 95};
        for (int b = 0; b < 5; b++) {
            fprintf(f, "mc_band_p%d=", pcts[b]);
            for (int k = 0; k < path_points; k++) {
                for (int it = 0; it < MC_ITERATIONS; it++) column[it] = mc_paths[it][k];
                qsort(column, MC_ITERATIONS, sizeof(float), compare_floats);
                int idx = pcts[b] * MC_ITERATIONS / 100;
                if (idx >= MC_ITERATIONS) idx = MC_ITERATIONS - 1;
                fprintf(f, "%s%.0f", k ? "," : "", column[idx]);
            }
            fprintf(f, "\n");
        }
        fprintf(f, "mc_sample_paths=");
        for (int s_i = 0; s_i < MC_SAMPLE_PATHS; s_i++) {
            int it = s_i * (MC_ITERATIONS / MC_SAMPLE_PATHS);
            for (int k = 0; k < path_points; k++)
                fprintf(f, "%s%.0f", k ? "," : (s_i ? ";" : ""), mc_paths[it][k]);
        }
        fprintf(f, "\n");
    }
    fprintf(f, "mc_ratio_mean=%.3f\n", noise.ratio_mean);
    fprintf(f, "mc_ratio_sd=%.3f\n", noise.ratio_sd);
    fprintf(f, "mc_assumed=%d\n", used_rows < MC_MIN_HISTORY ? 1 : 0);
    fprintf(f, "history_days=%d\n", n);
    fprintf(f, "ema_fast=%.2f\n", ema_fast);
    fprintf(f, "ema_slow=%.2f\n", ema_slow);
    fprintf(f, "ew_sd=%.2f\n", ew_sd);
    fprintf(f, "velocity=%.2f\n", velocity);
    fprintf(f, "z_today=%.2f\n", z_today);
    fprintf(f, "z_last=%.2f\n", z_last);
    fprintf(f, "anomaly=%s\n", anomaly);
    {   /* last SERIES_DAYS history days, oldest first, matching /history */
        int from = (n > SERIES_DAYS) ? n - SERIES_DAYS : 0;
        fprintf(f, "z_series=");
        for (int i = from; i < n; i++) fprintf(f, "%s%s:%.2f", i > from ? "," : "", rows[i].date, i < 1 ? 0.0 : z_hist[i]);
        fprintf(f, "\nbase_series=");
        for (int i = from; i < n; i++) fprintf(f, "%s%.2f", i > from ? "," : "", base_hist[i]);
        fprintf(f, "\nsd_series=");
        for (int i = from; i < n; i++) fprintf(f, "%s%.2f", i > from ? "," : "", sd_hist[i]);
        fprintf(f, "\nsd_today=%.2f\n", sd_used);
    }
    fprintf(f, "streak=%d\n", s->streak);
    fprintf(f, "best_streak=%d\n", s->best_streak);
    fprintf(f, "no_spend_days=%d\n", s->no_spend_days);
    fprintf(f, "bonus_today=%.2f\n", m->bonus);
    fprintf(f, "weekday=%s\n", weekday_name(today));
    fprintf(f, "weekday_weight=%.3f\n", m->weekday_weight);
    fprintf(f, "amort_debt=%.2f\n", st->amort_debt);
    fprintf(f, "amort_days_left=%d\n", st->amort_days_left);
    fprintf(f, "amort_installment=%.2f\n", m->installment);
    fprintf(f, "today_save_pct=%.1f\n", m->today_save_pct);
    commit_atomic_write(f, tmp_name, "insights.txt");
}

void save_state(PlanState *st) {
    /* Catches goals set up, imported or left due today without being funded. */
    extend_late_goals(st, date_to_days(st->current_date));
    if (st->save_pct < MIN_SAVE_PCT) st->save_pct = MIN_SAVE_PCT;
    if (st->save_pct > 100.0) st->save_pct = 100.0;
    if (st->base_save_pct < MIN_SAVE_PCT) st->base_save_pct = MIN_SAVE_PCT;
    if (st->base_save_pct > 100.0) st->base_save_pct = 100.0;
    if (!is_discipline(st)) {
        st->amort_debt = 0.0;
        st->amort_days_left = 0;
    }
    for (int i = 0; i < st->goal_count; i++) {
        if (st->goals[i].saved + 0.005 >= st->goals[i].price) st->goals[i].saved = st->goals[i].price;
    }

    int hn = load_history(g_history, MAX_HISTORY);
    StreakInfo streaks = compute_streaks(g_history, hn, st->current_date);
    DailyMetrics m;
    compute_daily_metrics(st, &streaks, &m, 1);

    double spend_pct = 100.0 - st->save_pct;
    double left_today = m.eff_cap - st->spent_today;

    char spends[MAX_TODAY_SPENDS * 16 + 2] = "-";
    for (int i = 0, off = 0; i < st->today_spend_count; i++) {
        off += snprintf(spends + off, sizeof(spends) - off, "%s%.2f", i ? "," : "", st->today_spends[i]);
    }

    char tmp_name[64];
    FILE *fp = begin_atomic_write("plan.txt", tmp_name, sizeof(tmp_name));
    if (fp) {
        fprintf(fp, "%s|%.2f|%.2f|%.1f|%s|%.2f|%d|%.1f|%d|%d|%.2f|%.2f|%.2f|%.2f|%.2f|%d|%d|%d|%.2f|%d|%s"
                    "|%.1f|%.2f|%d|%.3f|%.2f|%.2f|%.2f|%.2f|%d|%.1f|%s|%d\n",
                st->mode, st->balance, st->monthly_income, st->save_pct, st->current_date,
                st->spent_today, st->days_passed, spend_pct, m.days_left, m.paydays_left,
                m.daily_100, m.daily_save, m.daily_spend, m.eff_cap, left_today,
                m.req_save_pct, m.pending_delay, m.preview_disc_pct, m.spend_cushion,
                m.days_to_payday, m.status,
                st->base_save_pct, st->amort_debt, st->amort_days_left,
                m.weekday_weight, m.plan_cap, m.bonus, m.installment,
                m.preview_debt, m.preview_amort_days, m.today_save_pct, spends, m.preview_late_goals);
        commit_atomic_write(fp, tmp_name, "plan.txt");
    }

    int active_found = 0;
    FILE *fg = begin_atomic_write("goals.txt", tmp_name, sizeof(tmp_name));
    if (fg) {
        for (int i = 0; i < st->goal_count; i++) {
            Goal *g = &st->goals[i];
            int g_days = count_days_between_dates(st->current_date, g->deadline);
            if (g->saved + 0.005 >= g->price) {
                g->pending_delay = 0;
                if (strcmp(st->current_date, g->deadline) >= 0) {
                    strcpy(g->status, "BUY_NOW");
                } else if (i > 0 && is_secondary_goal_safe_to_buy_now(st, i, st->balance - st->spent_today)) {
                    strcpy(g->status, "BUYABLE_SAFE");
                } else {
                    strcpy(g->status, "WAIT_DEADLINE");
                }
            } else if (!active_found) {
                active_found = 1;
                g->pending_delay = m.pending_delay;
                if (g_days == 0) strcpy(g->status, "OVERDUE");
                else if (st->spent_today > m.eff_cap + 0.005) strcpy(g->status, "OVERSPENT");
                else strcpy(g->status, "ACTIVE");
            } else {
                g->pending_delay = m.pending_delay;
                strcpy(g->status, "QUEUED");
            }
            fprintf(fg, "%s|%.2f|%s|%.2f|%d|%d|%s|%d\n",
                    g->name, g->price, g->deadline, g->saved,
                    g->delayed_days, g->pending_delay, g->status, g->late_days);
        }
        commit_atomic_write(fg, tmp_name, "goals.txt");
    }

    write_insights(st, &m, &streaks, g_history, hn);
}

/* ===================================================================
 * HTTP server
 * =================================================================== */

/* Sends a 400 and moves on to the next request. A plain block, not do/while(0),
 * because `continue` must reach the server loop. Never put `else` after it. */
#define REPLY_AND_NEXT(status, code) { \
        send_response_status(client_socket, status, "text/plain", code); \
        closesocket(client_socket); \
        continue; \
    }
#define REJECT(code) REPLY_AND_NEXT("400 Bad Request", code)

void set_recv_timeout(SOCKET s, int ms) {
    DWORD timeout = (DWORD)ms;
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout, sizeof(timeout));
}

typedef struct {
    const char *path;   /* request path, as sent after "GET " */
    const char *file;
    const char *type;
} StaticFile;

static const StaticFile STATIC_FILES[] = {
    { "/style.css",            "style.css",            "text/css" },
    { "/app.js",               "app.js",               "application/javascript" },
    { "/manifest.webmanifest", "manifest.webmanifest", "application/manifest+json" },
    { "/icon.svg",             "icon.svg",             "image/svg+xml" },
    { "/vendor/chart.umd.min.js", "vendor/chart.umd.min.js", "application/javascript" },  /* Chart.js 4.6.3, MIT */
    { "/vendor/figtree-latin.woff2", "vendor/figtree-latin.woff2", "font/woff2" },       /* Figtree, OFL */
};

/* The whitelisted file for a request line's path, or NULL. */
const StaticFile *static_file_for(const char *path_start) {
    for (size_t i = 0; i < sizeof(STATIC_FILES) / sizeof(STATIC_FILES[0]); i++) {
        size_t n = strlen(STATIC_FILES[i].path);
        if (strncmp(path_start, STATIC_FILES[i].path, n) == 0 && path_start[n] == ' ')
            return &STATIC_FILES[i];
    }
    return NULL;
}

static char g_buffer[BUFFER_SIZE];

int main(void) {
    WSADATA wsa;
    SOCKET server_fd, client_socket;
    struct sockaddr_in address;
    int addrlen = sizeof(address);
    char *buffer = g_buffer;

    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 1;

    server_fd = socket(AF_INET, SOCK_STREAM, 0);
    memset(&address, 0, sizeof(address));
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK); /* 127.0.0.1 only: not reachable from the network */
    address.sin_port = htons(PORT);

    if (bind(server_fd, (struct sockaddr *)&address, sizeof(address)) == SOCKET_ERROR) {
        printf("Bind failed! Close old app.exe first.\n");
        return 1;
    }

    listen(server_fd, 16);

    /* Recompute the derived numbers once at startup, so files written by an
     * older build (or edited by hand) never show stale values. */
    {
        PlanState st;
        if (load_state(&st)) save_state(&st);
    }
    printf("DreamCatcher running at http://localhost:%d\n", PORT);

    while (1) {
        addrlen = sizeof(address);
        client_socket = accept(server_fd, (struct sockaddr *)&address, &addrlen);
        if (client_socket == INVALID_SOCKET) continue;
        set_recv_timeout(client_socket, RECV_TIMEOUT_MS);

        memset(buffer, 0, BUFFER_SIZE);
        int got = receive_full_request(client_socket, buffer, BUFFER_SIZE);
        if (got < 0) REPLY_AND_NEXT("413 Payload Too Large", "ERR_TOO_LARGE");
        if (got == 0) {                 /* idle or closed connection: drop it quietly */
            closesocket(client_socket);
            continue;
        }
        if (!is_trusted_request(buffer)) REPLY_AND_NEXT("403 Forbidden", "ERR_FORBIDDEN");

        if (strncmp(buffer, "GET / ", 6) == 0) {
            char *html = read_file("index.html");
            send_response(client_socket, "text/html", html);
            free(html);
        }
        /* The page's own files: only the names in this list can be fetched,
         * so no other file in the folder is reachable. */
        else if (strncmp(buffer, "GET /", 5) == 0 && static_file_for(buffer + 4)) {
            const StaticFile *sf = static_file_for(buffer + 4);
            send_static_file(client_socket, sf->file, sf->type);
        }
        else if (strncmp(buffer, "GET /plan ", 10) == 0) {
            char *plan = read_file("plan.txt");
            send_response(client_socket, "text/plain", plan);
            free(plan);
        }
        else if (strncmp(buffer, "GET /goals ", 11) == 0) {
            char *goals = read_file("goals.txt");
            send_response(client_socket, "text/plain", goals);
            free(goals);
        }
        else if (strncmp(buffer, "GET /history ", 13) == 0) {
            char *hist = read_file("history.txt");
            send_response(client_socket, "text/plain", hist);
            free(hist);
        }
        else if (strncmp(buffer, "GET /insights ", 14) == 0) {
            char *ins = read_file("insights.txt");
            send_response(client_socket, "text/plain", ins);
            free(ins);
        }
        else if (strncmp(buffer, "POST /reset ", 12) == 0) {
            remove("plan.txt");
            remove("goals.txt");
            remove("history.txt");
            remove("insights.txt");
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /setup ", 12) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            if (!body) REJECT("ERR_EMPTY_BODY");
            body += 4;
            PlanState st;
            memset(&st, 0, sizeof(PlanState));

            char *sp = NULL;
            char *tok = strtok_s(body, "|", &sp);
            if (tok) snprintf(st.mode, sizeof(st.mode), "%s", tok);
            normalize_mode(st.mode, sizeof(st.mode));
            tok = strtok_s(NULL, "|", &sp);
            if (tok) st.balance = atof(tok);
            tok = strtok_s(NULL, "|", &sp);
            if (tok) st.monthly_income = atof(tok);
            tok = strtok_s(NULL, "|", &sp);
            if (tok) st.save_pct = atof(tok);

            if (!isfinite(st.balance) || st.balance < 0.0 || !isfinite(st.monthly_income) || st.monthly_income < 0.0)
                REJECT("ERR_NEGATIVE_BALANCE");
            if (st.balance > MAX_AMOUNT || st.monthly_income > MAX_AMOUNT) REJECT("ERR_AMOUNT_TOO_LARGE");
            if (!isfinite(st.save_pct) || st.save_pct < MIN_SAVE_PCT || st.save_pct > 100.0)
                REJECT("ERR_INVALID_SAVE_PCT");
            st.base_save_pct = st.save_pct;

            bangkok_today(st.current_date, sizeof(st.current_date));

            const char *err_code = NULL;
            while (st.goal_count < MAX_GOALS) {
                char *gname = strtok_s(NULL, "|", &sp);
                char *gprice = strtok_s(NULL, "|", &sp);
                char *gdl = strtok_s(NULL, "|\r\n", &sp);
                if (!gname && !gprice && !gdl) break;
                if (!gname || !gprice || !gdl) { err_code = "ERR_MALFORMED_GOAL"; break; }

                double price_val = atof(gprice);
                if (!isfinite(price_val) || price_val <= 0.0) { err_code = "ERR_INVALID_PRICE"; break; }
                if (price_val > MAX_AMOUNT) { err_code = "ERR_AMOUNT_TOO_LARGE"; break; }
                if ((err_code = deadline_error(gdl, st.current_date)) != NULL) break;

                Goal *g = &st.goals[st.goal_count];
                sanitize_goal_name(gname, g->name, sizeof(g->name));
                if (strlen(g->name) == 0) { err_code = "ERR_EMPTY_GOAL_NAME"; break; }
                g->price = price_val;
                snprintf(g->deadline, sizeof(g->deadline), "%s", gdl);
                st.goal_count++;
            }

            if (err_code != NULL) REJECT(err_code);
            if (st.goal_count == 0) REJECT("ERR_NO_GOALS");

            if (!replace_history(NULL, 0)) REPLY_AND_NEXT("500 Internal Server Error", "ERR_WRITE_FAILED");
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /import ", 13) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            if (!body) REJECT("ERR_EMPTY_BODY");
            body += 4;
            PlanState st;
            memset(&st, 0, sizeof(PlanState));

            /* Validate everything first, then write files: a rejected import
             * must not wipe the current plan's history. */
            static HistoryRow imported[MAX_HISTORY];
            int imported_n = 0;
            char *saveptr = NULL;
            char *line = strtok_s(body, "\r\n", &saveptr);
            int first_line = 1;
            const char *err_code = NULL;

            while (line != NULL) {
                if (first_line) {
                    first_line = 0;
                    st.base_save_pct = -1.0;
                    int got = sscanf(line, "%15[^|]|%lf|%lf|%lf|%31[^|]|%lf|%d|%lf|%lf|%d",
                                     st.mode, &st.balance, &st.monthly_income, &st.save_pct,
                                     st.current_date, &st.spent_today, &st.days_passed,
                                     &st.base_save_pct, &st.amort_debt, &st.amort_days_left);
                    if (got < 7 || !is_valid_iso_date(st.current_date)) { err_code = "ERR_MALFORMED_PLAN"; break; }
                    normalize_mode(st.mode, sizeof(st.mode));
                    if (!isfinite(st.balance) || st.balance < 0.0 ||
                        !isfinite(st.monthly_income) || st.monthly_income < 0.0 ||
                        !isfinite(st.spent_today) || st.spent_today < 0.0 ||
                        !isfinite(st.amort_debt) || st.amort_debt < 0.0 || st.amort_days_left < 0) {
                        err_code = "ERR_NEGATIVE_VALUE";
                        break;
                    }
                    if (st.balance > MAX_AMOUNT || st.monthly_income > MAX_AMOUNT ||
                        st.spent_today > MAX_AMOUNT || st.amort_debt > MAX_AMOUNT) {
                        err_code = "ERR_AMOUNT_TOO_LARGE";
                        break;
                    }
                    if (!isfinite(st.save_pct) || st.save_pct < MIN_SAVE_PCT) st.save_pct = MIN_SAVE_PCT;
                    if (st.save_pct > 100.0) st.save_pct = 100.0;
                    if (got < 8 || !isfinite(st.base_save_pct) || st.base_save_pct < MIN_SAVE_PCT)
                        st.base_save_pct = st.save_pct;
                    if (st.amort_debt > 0.0 && st.amort_days_left == 0) st.amort_days_left = AMORT_WINDOW_DAYS;
                } else if (strncmp(line, "GOAL|", 5) == 0 && st.goal_count < MAX_GOALS) {
                    char *gsp = NULL;
                    char *t_name = strtok_s(line + 5, "|", &gsp);
                    char *t_price = strtok_s(NULL, "|", &gsp);
                    char *t_dl = strtok_s(NULL, "|", &gsp);
                    char *t_saved = strtok_s(NULL, "|", &gsp);
                    char *t_del = strtok_s(NULL, "|\r\n", &gsp);

                    if (t_name && t_price && t_dl) {
                        double p_val = atof(t_price);
                        double s_val = t_saved ? atof(t_saved) : 0.0;
                        if (!isfinite(p_val) || p_val <= 0.0 || !isfinite(s_val) || s_val < 0.0) {
                            err_code = "ERR_INVALID_PRICE";
                            break;
                        }
                        if (p_val > MAX_AMOUNT || s_val > MAX_AMOUNT) {
                            err_code = "ERR_AMOUNT_TOO_LARGE";
                            break;
                        }
                        if ((err_code = deadline_error(t_dl, st.current_date)) != NULL) break;
                        Goal *g = &st.goals[st.goal_count];
                        sanitize_goal_name(t_name, g->name, sizeof(g->name));
                        g->price = p_val;
                        snprintf(g->deadline, sizeof(g->deadline), "%s", t_dl);
                        g->saved = s_val;
                        g->delayed_days = t_del ? atoi(t_del) : 0;
                        st.goal_count++;
                    }
                } else if (strncmp(line, "HIST|", 5) == 0 && imported_n < MAX_HISTORY) {
                    HistoryRow *r = &imported[imported_n];
                    if (sscanf(line + 5, "%31[^|]|%lf|%lf|%lf|%d",
                               r->date, &r->spent, &r->limit, &r->saved, &r->overspent) == 5
                        && is_valid_iso_date(r->date)) {
                        imported_n++;
                    }
                }
                line = strtok_s(NULL, "\r\n", &saveptr);
            }

            if (err_code == NULL && first_line) err_code = "ERR_MALFORMED_PLAN";
            if (err_code == NULL && st.goal_count == 0) err_code = "ERR_NO_GOALS";
            if (err_code != NULL) REJECT(err_code);

            if (!replace_history(imported, imported_n)) REPLY_AND_NEXT("500 Internal Server Error", "ERR_WRITE_FAILED");
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /addgoal ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            if (st.goal_count >= MAX_GOALS) REJECT("ERR_QUEUE_FULL");
            body += 4;
            char *sp = NULL;
            char *t_name = strtok_s(body, "|", &sp);
            char *t_price = strtok_s(NULL, "|", &sp);
            char *t_dl = strtok_s(NULL, "|\r\n", &sp);

            if (!t_name || !t_price || !t_dl) REJECT("ERR_MALFORMED_GOAL");
            double price = atof(t_price);
            if (!isfinite(price) || price <= 0.0) REJECT("ERR_INVALID_PRICE");
            if (price > MAX_AMOUNT) REJECT("ERR_AMOUNT_TOO_LARGE");
            const char *dl_err = deadline_error(t_dl, st.current_date);
            if (dl_err) REJECT(dl_err);

            Goal *g = &st.goals[st.goal_count];
            memset(g, 0, sizeof(*g));
            sanitize_goal_name(t_name, g->name, sizeof(g->name));
            if (strlen(g->name) == 0) REJECT("ERR_EMPTY_GOAL_NAME");
            g->price = price;
            snprintf(g->deadline, sizeof(g->deadline), "%s", t_dl);
            st.goal_count++;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /movegoal ", 15) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            int idx = 0, dir = 0;
            if (sscanf(body, "%d|%d", &idx, &dir) != 2 || (dir != -1 && dir != 1)) REJECT("ERR_BAD_REQUEST");
            int target = idx + dir;
            if (idx < 0 || idx >= st.goal_count || target < 0 || target >= st.goal_count) REJECT("ERR_BAD_GOAL_INDEX");
            Goal tmp = st.goals[idx];
            st.goals[idx] = st.goals[target];
            st.goals[target] = tmp;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /buygoal ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            int idx = atoi(body);
            if (idx < 0 || idx >= st.goal_count) REJECT("ERR_BAD_GOAL_INDEX");
            Goal *g = &st.goals[idx];
            int is_funded = (g->saved + 0.005 >= g->price);
            int is_deadline_due = (strcmp(st.current_date, g->deadline) >= 0);
            int is_safe_early = (idx > 0 && is_secondary_goal_safe_to_buy_now(&st, idx, st.balance - st.spent_today));
            if (!is_funded || (!is_deadline_due && !is_safe_early)) REJECT("ERR_NOT_READY_TO_BUY");

            /* The goal is paid from its own locked fund. That money already left
             * `balance` when it was locked, so balance must not be charged again. */
            for (int i = idx; i < st.goal_count - 1; i++) st.goals[i] = st.goals[i + 1];
            st.goal_count--;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /delgoal ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            int idx = atoi(body);
            if (idx < 0 || idx >= st.goal_count) REJECT("ERR_BAD_GOAL_INDEX");
            /* Removing (not buying) a goal unlocks its saved money back into cash. */
            st.balance += st.goals[idx].saved;
            for (int i = idx; i < st.goal_count - 1; i++) st.goals[i] = st.goals[i + 1];
            st.goal_count--;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /setmode ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            if (strncmp(body, "chill", 5) != 0 && strncmp(body, "discipline", 10) != 0) REJECT("ERR_BAD_REQUEST");
            char new_mode[16];
            snprintf(new_mode, sizeof(new_mode), "%s", body);
            normalize_mode(new_mode, sizeof(new_mode));
            if (strcmp(new_mode, st.mode) != 0) {
                strcpy(st.mode, new_mode);
                st.amort_debt = 0.0;
                st.amort_days_left = 0;
                st.save_pct = st.base_save_pct;
            }
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /resplit ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            double pct = atof(body);
            if (!isfinite(pct) || pct < MIN_SAVE_PCT || pct > 100.0) REJECT("ERR_INVALID_SAVE_PCT");
            st.save_pct = pct;
            st.base_save_pct = pct;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /spend ", 12) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            char *endptr = NULL;
            double spend_val = strtod(body, &endptr);
            if (endptr == body || !isfinite(spend_val) || spend_val <= 0.0) REJECT("ERR_INVALID_SPEND");
            if (spend_val > MAX_AMOUNT || st.spent_today + spend_val > MAX_AMOUNT) REJECT("ERR_AMOUNT_TOO_LARGE");
            st.spent_today += spend_val;
            if (st.today_spend_count == MAX_TODAY_SPENDS) {   /* full: forget the oldest */
                memmove(st.today_spends, st.today_spends + 1, (MAX_TODAY_SPENDS - 1) * sizeof(double));
                st.today_spend_count--;
            }
            st.today_spends[st.today_spend_count++] = spend_val;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /whatif ", 13) == 0) {
            /* Ask Before You Buy: answers only, never saves (no save_state here). */
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            if (st.goal_count == 0) REJECT("ERR_NO_GOALS");
            char *endptr = NULL;
            double price = strtod(body, &endptr);
            if (endptr == body || !isfinite(price) || price <= 0.0) REJECT("ERR_INVALID_PRICE");
            if (price > MAX_AMOUNT || st.spent_today + price > MAX_AMOUNT) REJECT("ERR_AMOUNT_TOO_LARGE");
            int hn = load_history(g_history, MAX_HISTORY);
            StreakInfo streaks = compute_streaks(g_history, hn, st.current_date);
            DailyMetrics m;
            compute_daily_metrics(&st, &streaks, &m, 0);
            if (m.days_left <= 0) REJECT("ERR_DEADLINE_REACHED");
            static char answer[4096];
            format_whatif(&st, &streaks, price, answer, sizeof(answer));
            send_response(client_socket, "text/plain", answer);
        }
        else if (strncmp(buffer, "POST /undospend ", 16) == 0) {
            /* Takes back today's most recent expense (typo fix). Closed days are final. */
            PlanState st;
            if (!load_state(&st)) REJECT("ERR_NO_PLAN");
            if (st.today_spend_count == 0) REJECT("ERR_NOTHING_TO_UNDO");
            st.spent_today -= st.today_spends[--st.today_spend_count];
            if (st.spent_today < 0.005) st.spent_today = 0.0;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /setcash ", 14) == 0) {
            /* Reconcile with the real wallet. The body is ALL the money the user has
             * right now, goal jars included (what a banking app shows). Jars stay
             * locked; today's expenses stay logged, so they are added back
             * (they leave `balance` only when the day closes). */
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (!body || !load_state(&st)) REJECT("ERR_NO_PLAN");
            body += 4;
            char *endptr = NULL;
            double real_total = strtod(body, &endptr);
            if (endptr == body || !isfinite(real_total) || real_total < 0.0) REJECT("ERR_INVALID_CASH");
            if (real_total > MAX_AMOUNT) REJECT("ERR_AMOUNT_TOO_LARGE");
            double locked = 0.0;
            for (int i = 0; i < st.goal_count; i++) locked += st.goals[i].saved;
            st.balance = real_total - locked + st.spent_today;
            if (st.balance > -0.005 && st.balance < 0.005) st.balance = 0.0;
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /newday ", 13) == 0) {
            PlanState st;
            if (!load_state(&st)) REJECT("ERR_NO_PLAN");
            if (st.goal_count == 0) REJECT("ERR_NO_GOALS");
            int hn = load_history(g_history, MAX_HISTORY);
            StreakInfo streaks = compute_streaks(g_history, hn, st.current_date);
            DailyMetrics m;
            compute_daily_metrics(&st, &streaks, &m, 0);
            if (m.days_left <= 0) REJECT("ERR_DEADLINE_REACHED");

            HistoryRow row;
            snprintf(row.date, sizeof(row.date), "%s", st.current_date);
            row.spent = st.spent_today;
            DayOutcome o = close_day(&st, &m);
            row.limit = m.eff_cap;
            row.saved = o.saved_today;
            row.overspent = o.overspent;
            /* History is written first so save_state's streaks see the closed day.
             * If a crash hit after that but before the plan was saved, the plan is
             * still on this date: the retry must not record the same day twice. */
            if (hn == 0 || strcmp(g_history[hn - 1].date, row.date) != 0) append_history(&row);
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "GET ", 4) == 0) {
            send_response_status(client_socket, "404 Not Found", "text/plain", "ERR_NOT_FOUND");
        }
        else {
            send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_BAD_REQUEST");
        }

        closesocket(client_socket);
    }

    closesocket(server_fd);
    WSACleanup();
    return 0;
}
