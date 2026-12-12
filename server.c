#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <winsock2.h>
#include <ws2tcpip.h>

#pragma comment(lib, "ws2_32.lib")

#define PORT 8080
#define BUFFER_SIZE 32768
#define MAX_GOALS 3
#define MAX_GOAL_NAME_BYTES 512
#define MIN_SAVE_PCT 60.0
#define MAX_AMOUNT_THB 1000000000.0
#define MAX_SPEND_HISTORY 64

typedef struct {
    char name[MAX_GOAL_NAME_BYTES];
    double price;
    char deadline[32];
    double saved;
    int delayed_days;
    int pending_delay;
    char status[64];
} Goal;

typedef struct {
    char mode[16];          // "chill" or "discipline"
    double balance;
    double monthly_income;
    double save_pct;
    char current_date[32];
    double spent_today;
    int days_passed;
    int goal_count;
    Goal goals[MAX_GOALS];
    int undo_count;
    double undo_stack[MAX_SPEND_HISTORY];
    int redo_count;
    double redo_stack[MAX_SPEND_HISTORY];
} PlanState;

int is_leap_year(int y) {
    return ((y % 4 == 0 && y % 100 != 0) || (y % 400 == 0));
}

int days_in_month(int y, int m) {
    static const int dm[13] = {0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if (m == 2 && is_leap_year(y)) return 29;
    return dm[m];
}

int is_month_end(const char *date_str) {
    int y, m, d;
    if (sscanf(date_str, "%d-%d-%d", &y, &m, &d) != 3) return 0;
    return (d == days_in_month(y, m));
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

int count_days_between_dates(const char *start_date, const char *target_date) {
    int y1, m1, d1, y2, m2, d2;
    if (sscanf(start_date, "%d-%d-%d", &y1, &m1, &d1) != 3) return 0;
    if (sscanf(target_date, "%d-%d-%d", &y2, &m2, &d2) != 3) return 0;

    struct tm t1 = {0}, t2 = {0};
    t1.tm_year = y1 - 1900; t1.tm_mon = m1 - 1; t1.tm_mday = d1; t1.tm_hour = 12;
    t2.tm_year = y2 - 1900; t2.tm_mon = m2 - 1; t2.tm_mday = d2; t2.tm_hour = 12;

    double diff = difftime(mktime(&t2), mktime(&t1)) / (60 * 60 * 24);
    int total_days = (int)floor(diff + 0.5);
    return (total_days < 0) ? 0 : total_days;
}

int count_paydays_before_deadline(const char *current_date, const char *deadline) {
    int cy, cm, cd, dy, dm, dd;
    if (sscanf(current_date, "%d-%d-%d", &cy, &cm, &cd) != 3) return 0;
    if (sscanf(deadline, "%d-%d-%d", &dy, &dm, &dd) != 3) return 0;

    int count = 0;
    int y = cy, m = cm;

    while (1) {
        int last_d = days_in_month(y, m);
        if (y > dy || (y == dy && m > dm) || (y == dy && m == dm && last_d >= dd)) {
            break;
        }
        if (y > cy || (y == cy && m > cm) || (y == cy && m == cm && last_d > cd)) {
            count++;
        }
        m++;
        if (m > 12) {
            m = 1;
            y++;
        }
    }
    return count;
}

int get_days_to_next_payday(const char *current_date, const char *max_deadline) {
    int cy, cm, cd;
    if (sscanf(current_date, "%d-%d-%d", &cy, &cm, &cd) != 3) return 0;

    int y = cy, m = cm;
    int last_d = days_in_month(y, m);
    if (cd >= last_d) {
        m++;
        if (m > 12) {
            m = 1;
            y++;
        }
        last_d = days_in_month(y, m);
    }

    char next_pay[32];
    snprintf(next_pay, sizeof(next_pay), "%04d-%02d-%02d", y, m, last_d);

    if (strcmp(next_pay, max_deadline) >= 0) {
        return 0;
    }
    return count_days_between_dates(current_date, next_pay);
}

double compute_two_phase_daily_pool(double balance, double monthly_income,
                                    const char *cur_date, const char *max_dl, int days_to_max) {
    if (balance <= 0.0 || days_to_max <= 0) return 0.0;

    if (monthly_income > 0.0) {
        int days_to_pay = get_days_to_next_payday(cur_date, max_dl);
        if (days_to_pay > 0) {
            return balance / (double)days_to_pay;
        }
    }
    return balance / (double)days_to_max;
}

void add_days_to_date(const char *date_str, int add_days, char *out_date, size_t out_size) {
    int y, m, d;
    if (sscanf(date_str, "%d-%d-%d", &y, &m, &d) != 3) {
        snprintf(out_date, out_size, "%s", date_str);
        return;
    }

    struct tm t = {0};
    t.tm_year = y - 1900;
    t.tm_mon = m - 1;
    t.tm_mday = d + add_days;
    t.tm_hour = 12;
    mktime(&t);

    snprintf(out_date, out_size, "%04d-%02d-%02d", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday);
}

void sanitize_goal_name(const char *src, char *dst, size_t dst_size) {
    size_t j = 0;
    for (size_t i = 0; src[i] != '\0' && j + 1 < dst_size; i++) {
        char c = src[i];
        if (c == '|' || c == '\r' || c == '\n') c = ' ';
        dst[j++] = c;
    }
    dst[j] = '\0';
}

void parse_double_list(const char *csv, double *arr, int *out_count) {
    *out_count = 0;
    if (!csv || strcmp(csv, "-") == 0 || strlen(csv) == 0) return;

    char copy[2048];
    snprintf(copy, sizeof(copy), "%s", csv);
    char *sp = NULL;
    char *tok = strtok_s(copy, ",", &sp);
    while (tok && *out_count < MAX_SPEND_HISTORY) {
        double v = atof(tok);
        if (isfinite(v) && v > 0.0) {
            arr[(*out_count)++] = v;
        }
        tok = strtok_s(NULL, ",", &sp);
    }
}

void format_double_list(const double *arr, int count, char *out, size_t out_size) {
    if (count <= 0) {
        snprintf(out, out_size, "-");
        return;
    }
    size_t pos = 0;
    out[0] = '\0';
    for (int i = 0; i < count; i++) {
        int written = snprintf(out + pos, out_size - pos, "%s%.2f", (i > 0 ? "," : ""), arr[i]);
        if (written < 0 || (size_t)written >= out_size - pos) break;
        pos += (size_t)written;
    }
}

void append_history(const char *date_str, double spent, double limit, double saved, int overspent_flag) {
    FILE *f = fopen("history.txt", "a");
    if (f) {
        fprintf(f, "%s|%.2f|%.2f|%.2f|%d\n", date_str, spent, limit, saved, overspent_flag);
        fclose(f);
    }
}

void clear_history() {
    FILE *f = fopen("history.txt", "w");
    if (f) fclose(f);
}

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

char* read_file(const char *filename) {
    FILE *f = fopen(filename, "rb");
    if (!f) return _strdup("");
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *data = (char*)malloc(len + 1);
    fread(data, 1, len, f);
    data[len] = '\0';
    fclose(f);
    return data;
}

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
    char *cl = strstr(buffer, "Content-Length:");
    if (!cl) cl = strstr(buffer, "content-length:");
    if (cl) sscanf(cl + 15, "%d", &content_length);

    int header_bytes = (int)((header_end + 4) - buffer);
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

int load_state(PlanState *st) {
    memset(st, 0, sizeof(PlanState));
    strcpy(st->mode, "discipline");
    st->save_pct = MIN_SAVE_PCT;

    FILE *fp = fopen("plan.txt", "r");
    if (!fp) return 0;

    char line[4096];
    if (!fgets(line, sizeof(line), fp)) {
        fclose(fp);
        return 0;
    }
    fclose(fp);

    char *sp = NULL;
    char *fields[25] = {0};
    int fcount = 0;
    char *tok = strtok_s(line, "|\r\n", &sp);
    while (tok && fcount < 25) {
        fields[fcount++] = tok;
        tok = strtok_s(NULL, "|\r\n", &sp);
    }

    if (fcount < 7) return 0;

    snprintf(st->mode, sizeof(st->mode), "%s", fields[0]);
    st->balance = atof(fields[1]);
    st->monthly_income = atof(fields[2]);
    st->save_pct = atof(fields[3]);
    snprintf(st->current_date, sizeof(st->current_date), "%s", fields[4]);
    st->spent_today = atof(fields[5]);
    st->days_passed = atoi(fields[6]);

    if (st->save_pct < MIN_SAVE_PCT) st->save_pct = MIN_SAVE_PCT;
    if (st->save_pct > 100.0) st->save_pct = 100.0;

    if (fcount >= 23) {
        parse_double_list(fields[21], st->undo_stack, &st->undo_count);
        parse_double_list(fields[22], st->redo_stack, &st->redo_count);
    }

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

            if (t_name && t_price && t_dl && t_saved) {
                sanitize_goal_name(t_name, g->name, sizeof(g->name));
                g->price = atof(t_price);
                snprintf(g->deadline, sizeof(g->deadline), "%s", t_dl);
                g->saved = atof(t_saved);
                g->delayed_days = t_del ? atoi(t_del) : 0;
                g->pending_delay = t_pend ? atoi(t_pend) : 0;
                snprintf(g->status, sizeof(g->status), "%s", t_stat ? t_stat : "ACTIVE");
                st->goal_count++;
            }
        }
        fclose(fg);
    }
    return 1;
}

void get_latest_deadline(const PlanState *st, char *out_deadline, size_t out_size) {
    snprintf(out_deadline, out_size, "%s", st->current_date);
    for (int i = 0; i < st->goal_count; i++) {
        if (strcmp(st->goals[i].deadline, out_deadline) > 0) {
            snprintf(out_deadline, out_size, "%s", st->goals[i].deadline);
        }
    }
}

int can_fund_goals_on_schedule(const PlanState *st, const char *sim_start_date,
                               double start_balance, const double *start_saved,
                               const char *const *deadlines, double test_save_pct) {
    if (st->goal_count == 0) return 1;

    char max_dl[32];
    snprintf(max_dl, sizeof(max_dl), "%s", sim_start_date);
    for (int i = 0; i < st->goal_count; i++) {
        if (strcmp(deadlines[i], max_dl) > 0) {
            snprintf(max_dl, sizeof(max_dl), "%s", deadlines[i]);
        }
    }

    int total_sim_days = count_days_between_dates(sim_start_date, max_dl);
    double bal = start_balance;
    double saved[MAX_GOALS];
    for (int i = 0; i < st->goal_count; i++) saved[i] = start_saved[i];

    for (int i = 0; i < st->goal_count; i++) {
        if (strcmp(deadlines[i], sim_start_date) <= 0 && saved[i] + 0.005 < st->goals[i].price) {
            return 0;
        }
    }

    char cur[32];
    snprintf(cur, sizeof(cur), "%s", sim_start_date);

    for (int step = 0; step < total_sim_days; step++) {
        int days_to_max = total_sim_days - step;
        double daily_100 = compute_two_phase_daily_pool(bal, st->monthly_income, cur, max_dl, days_to_max);

        double lockable = (bal < daily_100) ? ((bal > 0.0) ? bal : 0.0) : daily_100;
        double daily_save = lockable * (test_save_pct / 100.0);
        double daily_spend = lockable * ((100.0 - test_save_pct) / 100.0);

        double rem_save = daily_save;
        for (int i = 0; i < st->goal_count; i++) {
            double need = st->goals[i].price - saved[i];
            if (need > 0.0 && rem_save > 0.0) {
                double add = (rem_save >= need) ? need : rem_save;
                saved[i] += add;
                rem_save -= add;
            }
        }
        double actual_saved = daily_save - rem_save;
        if (lockable > 0.0) {
            bal -= (daily_spend + actual_saved);
            if (bal < 0.0 && bal > -0.005) bal = 0.0;
        }

        char next_d[32];
        add_days_to_date(cur, 1, next_d, sizeof(next_d));
        snprintf(cur, sizeof(cur), "%s", next_d);

        if (st->monthly_income > 0.0 && is_month_end(cur) && strcmp(cur, max_dl) < 0) {
            bal += st->monthly_income;
        }

        for (int i = 0; i < st->goal_count; i++) {
            if (strcmp(deadlines[i], cur) == 0 && saved[i] + 0.005 < st->goals[i].price) {
                return 0;
            }
        }
    }

    for (int i = 0; i < st->goal_count; i++) {
        if (saved[i] + 0.005 < st->goals[i].price) return 0;
    }
    return 1;
}

int is_secondary_goal_safe_to_buy_now(const PlanState *st, int goal_idx,
                                      double avail_balance, const double *cur_saved,
                                      const char *const *dl_ptrs) {
    if (goal_idx <= 0 || goal_idx >= st->goal_count) return 0;
    if (cur_saved[goal_idx] + 0.005 < st->goals[goal_idx].price) return 0;
    if (avail_balance < -0.005) return 0;

    return can_fund_goals_on_schedule(st, st->current_date, avail_balance, cur_saved, dl_ptrs, st->save_pct);
}

int find_required_save_pct(const PlanState *st, const char *sim_start_date,
                           double start_balance, const double *start_saved,
                           const char *const *deadlines) {
    for (int pct = (int)MIN_SAVE_PCT; pct <= 100; pct++) {
        if (can_fund_goals_on_schedule(st, sim_start_date, start_balance, start_saved, deadlines, (double)pct)) {
            return pct;
        }
    }
    return 999;
}

int find_minimum_delay_days(const PlanState *st, const char *sim_start_date,
                            double start_balance, const double *start_saved,
                            const char *const *base_deadlines, double test_save_pct) {
    char shifted[MAX_GOALS][32];
    const char *ptrs[MAX_GOALS];

    for (int delay = 0; delay <= 730; delay++) {
        for (int i = 0; i < st->goal_count; i++) {
            if (start_saved[i] + 0.005 >= st->goals[i].price) {
                snprintf(shifted[i], sizeof(shifted[i]), "%s", base_deadlines[i]);
            } else {
                add_days_to_date(base_deadlines[i], delay, shifted[i], sizeof(shifted[i]));
            }
            ptrs[i] = shifted[i];
        }
        if (can_fund_goals_on_schedule(st, sim_start_date, start_balance, start_saved, ptrs, test_save_pct)) {
            return delay;
        }
    }
    return -1;
}

int compute_discipline_next_save_pct(const PlanState *st, const char *tomorrow,
                                     double bal_after, const double *saved_after,
                                     const char *const *dl_ptrs, double overspent_amt,
                                     double proj_cash_after, int days_left_tomorrow) {
    int sim_req = find_required_save_pct(st, tomorrow, bal_after, saved_after, dl_ptrs);
    if (sim_req > 100) return 999;

    int cur_pct = (int)ceil(st->save_pct);
    if (cur_pct < (int)MIN_SAVE_PCT) cur_pct = (int)MIN_SAVE_PCT;

    int pct_bump = 1;
    if (proj_cash_after > 0.0 && days_left_tomorrow > 0) {
        double avg_daily_pool = proj_cash_after / (double)days_left_tomorrow;
        if (avg_daily_pool > 0.01) {
            pct_bump = (int)ceil((overspent_amt / avg_daily_pool) * 100.0);
            if (pct_bump < 1) pct_bump = 1;
        }
    }

    int tightened = cur_pct + pct_bump;
    if (tightened > 100) tightened = 100;

    int final_pct = (sim_req > tightened) ? sim_req : tightened;
    if (final_pct > 100) final_pct = 100;
    return final_pct;
}

void compute_daily_metrics(const PlanState *st, double *out_daily_100, double *out_daily_save,
                           double *out_daily_spend, double *out_eff_cap, int *out_days_left,
                           int *out_paydays_left, int *out_req_save_pct, int *out_pending_delay,
                           int *out_preview_disc_pct, double *out_spend_cushion,
                           int *out_days_to_payday, char *out_overall_status, size_t status_size) {
    char max_dl[32];
    get_latest_deadline(st, max_dl, sizeof(max_dl));

    int days_left = count_days_between_dates(st->current_date, max_dl);
    int paydays_left = (days_left > 0) ? count_paydays_before_deadline(st->current_date, max_dl) : 0;
    int days_to_payday = (days_left > 0 && st->monthly_income > 0.0) ? get_days_to_next_payday(st->current_date, max_dl) : 0;

    double future_income = st->monthly_income * (double)paydays_left;
    double proj_cash = st->balance + future_income;

    double daily_100 = compute_two_phase_daily_pool(st->balance, st->monthly_income, st->current_date, max_dl, days_left);

    double daily_save = daily_100 * (st->save_pct / 100.0);
    double daily_spend = daily_100 * ((100.0 - st->save_pct) / 100.0);

    double eff_cap = daily_spend;
    if (days_left > 0 && st->balance < daily_spend - 0.005) {
        eff_cap = (st->balance > 0.0) ? st->balance : 0.0;
    }

    double cur_saved[MAX_GOALS];
    const char *dl_ptrs[MAX_GOALS];
    int all_funded = (st->goal_count > 0);
    int all_ready_to_buy = (st->goal_count > 0);
    double total_goal_needed = 0.0;

    for (int i = 0; i < st->goal_count; i++) {
        cur_saved[i] = st->goals[i].saved;
        dl_ptrs[i] = st->goals[i].deadline;
        if (cur_saved[i] + 0.005 < st->goals[i].price) {
            all_funded = 0;
            all_ready_to_buy = 0;
            total_goal_needed += (st->goals[i].price - cur_saved[i]);
        } else if (strcmp(st->current_date, st->goals[i].deadline) < 0) {
            all_ready_to_buy = 0;
        }
    }

    double spend_cushion = (proj_cash - st->spent_today) - total_goal_needed;

    int req_save_pct = find_required_save_pct(st, st->current_date, st->balance, cur_saved, dl_ptrs);

    int pending_delay = 0;
    int preview_disc_pct = (int)ceil(st->save_pct);

    if (days_left > 0 && st->spent_today > eff_cap + 0.005) {
        double overspent_amt = st->spent_today - eff_cap;
        double lockable = (st->balance < daily_100) ? ((st->balance > 0.0) ? st->balance : 0.0) : daily_100;
        double saved_today = lockable - st->spent_today;
        if (saved_today < 0.0) saved_today = 0.0;

        double bal_after = st->balance - (st->spent_today + saved_today);
        double rem_save = saved_today;
        double saved_after[MAX_GOALS];
        for (int i = 0; i < st->goal_count; i++) {
            saved_after[i] = cur_saved[i];
            double need = st->goals[i].price - saved_after[i];
            if (need > 0.0 && rem_save > 0.0) {
                double add = (rem_save >= need) ? need : rem_save;
                saved_after[i] += add;
                rem_save -= add;
            }
        }

        char tomorrow[32];
        add_days_to_date(st->current_date, 1, tomorrow, sizeof(tomorrow));
        if (st->monthly_income > 0.0 && is_month_end(tomorrow) && strcmp(tomorrow, max_dl) < 0) {
            bal_after += st->monthly_income;
        }

        int days_left_tom = days_left - 1;
        int paydays_tom = (days_left_tom > 0) ? count_paydays_before_deadline(tomorrow, max_dl) : 0;
        double proj_cash_tom = bal_after + (st->monthly_income * (double)paydays_tom);

        if (strcmp(st->mode, "discipline") == 0) {
            int disc_pct = compute_discipline_next_save_pct(st, tomorrow, bal_after, saved_after,
                                                            dl_ptrs, overspent_amt, proj_cash_tom, days_left_tom);
            if (disc_pct <= 100) {
                preview_disc_pct = disc_pct;
                pending_delay = 0;
            } else {
                preview_disc_pct = 100;
                int d = find_minimum_delay_days(st, tomorrow, bal_after, saved_after, dl_ptrs, 100.0);
                pending_delay = (d > 0) ? d : 0;
            }
        } else {
            int d = find_minimum_delay_days(st, tomorrow, bal_after, saved_after, dl_ptrs, st->save_pct);
            pending_delay = (d > 0) ? d : 0;
        }
    }

    const char *status = "ON_TRACK";
    if (st->goal_count == 0) {
        status = "NO_GOALS";
    } else if (all_ready_to_buy) {
        status = "ALL_GOALS_FUNDED";
    } else if (all_funded) {
        status = "WAITING_DEADLINE";
    } else if (days_left == 0) {
        status = "DEADLINE_PASSED";
    } else if (spend_cushion < -0.005) {
        status = "CANT_AFFORD";
    } else if (st->spent_today > eff_cap + 0.005) {
        status = (st->balance - st->spent_today < -0.005) ? "PRE_PAYDAY_DEFICIT" : "OVERSPENT_TODAY";
    } else if (st->balance < -0.005) {
        status = "PRE_PAYDAY_DEFICIT";
    } else if (eff_cap <= 0.005) {
        status = "ZERO_SPEND_RECOVERY";
    } else if (req_save_pct > (int)ceil(st->save_pct)) {
        status = "SPLIT_TOO_LOW";
    } else if (days_to_payday > 0) {
        status = "PRE_PAYDAY_SURVIVAL";
    }

    *out_daily_100 = daily_100;
    *out_daily_save = daily_save;
    *out_daily_spend = daily_spend;
    *out_eff_cap = eff_cap;
    *out_days_left = days_left;
    *out_paydays_left = paydays_left;
    *out_req_save_pct = req_save_pct;
    *out_pending_delay = pending_delay;
    *out_preview_disc_pct = preview_disc_pct;
    *out_spend_cushion = spend_cushion;
    *out_days_to_payday = days_to_payday;
    snprintf(out_overall_status, status_size, "%s", status);
}

void save_state(PlanState *st) {
    if (st->save_pct < MIN_SAVE_PCT) st->save_pct = MIN_SAVE_PCT;
    if (st->save_pct > 100.0) st->save_pct = 100.0;
    if (strcmp(st->mode, "chill") == 0 && st->monthly_income <= 0.0) {
        strcpy(st->mode, "discipline");
    }

    double daily_100, daily_save, daily_spend, eff_cap, spend_cushion;
    int days_left, paydays_left, req_save_pct, pending_delay, preview_disc_pct, days_to_payday;
    char overall_status[64];

    compute_daily_metrics(st, &daily_100, &daily_save, &daily_spend, &eff_cap,
                          &days_left, &paydays_left, &req_save_pct, &pending_delay,
                          &preview_disc_pct, &spend_cushion, &days_to_payday,
                          overall_status, sizeof(overall_status));

    double spend_pct = 100.0 - st->save_pct;
    double left_today = eff_cap - st->spent_today;

    char undo_str[1024], redo_str[1024];
    format_double_list(st->undo_stack, st->undo_count, undo_str, sizeof(undo_str));
    format_double_list(st->redo_stack, st->redo_count, redo_str, sizeof(redo_str));

    FILE *fp = fopen("plan.txt", "w");
    if (fp) {
        fprintf(fp, "%s|%.2f|%.2f|%.1f|%s|%.2f|%d|%.1f|%d|%d|%.2f|%.2f|%.2f|%.2f|%.2f|%d|%d|%d|%.2f|%d|%s|%s|%s|%d|%d\n",
                st->mode, st->balance, st->monthly_income, st->save_pct, st->current_date,
                st->spent_today, st->days_passed, spend_pct, days_left, paydays_left,
                daily_100, daily_save, daily_spend, eff_cap, left_today,
                req_save_pct, pending_delay, preview_disc_pct, spend_cushion,
                days_to_payday, overall_status, undo_str, redo_str, st->undo_count, st->redo_count);
        fclose(fp);
    }

    double cur_saved[MAX_GOALS];
    const char *dl_ptrs[MAX_GOALS];
    for (int i = 0; i < st->goal_count; i++) {
        if (st->goals[i].saved + 0.005 >= st->goals[i].price) {
            st->goals[i].saved = st->goals[i].price;
        }
        cur_saved[i] = st->goals[i].saved;
        dl_ptrs[i] = st->goals[i].deadline;
    }

    int active_found = 0;
    FILE *fg = fopen("goals.txt", "w");
    if (fg) {
        for (int i = 0; i < st->goal_count; i++) {
            Goal *g = &st->goals[i];
            int g_days = count_days_between_dates(st->current_date, g->deadline);
            if (g->saved + 0.005 >= g->price) {
                g->saved = g->price;
                g->pending_delay = 0;
                if (strcmp(st->current_date, g->deadline) >= 0) {
                    strcpy(g->status, "BUY_NOW");
                } else if (i > 0 && is_secondary_goal_safe_to_buy_now(st, i, st->balance - st->spent_today, cur_saved, dl_ptrs)) {
                    strcpy(g->status, "BUYABLE_SAFE");
                } else {
                    strcpy(g->status, "WAIT_DEADLINE");
                }
            } else if (!active_found) {
                active_found = 1;
                g->pending_delay = pending_delay;
                if (g_days == 0) strcpy(g->status, "OVERDUE");
                else if (st->spent_today > eff_cap + 0.005) strcpy(g->status, "OVERSPENT");
                else strcpy(g->status, "ACTIVE");
            } else {
                g->pending_delay = pending_delay;
                strcpy(g->status, "QUEUED");
            }

            fprintf(fg, "%s|%.2f|%s|%.2f|%d|%d|%s\n",
                    g->name, g->price, g->deadline, g->saved,
                    g->delayed_days, g->pending_delay, g->status);
        }
        fclose(fg);
    }
}

int main() {
    WSADATA wsa;
    SOCKET server_fd, client_socket;
    struct sockaddr_in address;
    int addrlen = sizeof(address);
    char buffer[BUFFER_SIZE];

    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 1;

    server_fd = socket(AF_INET, SOCK_STREAM, 0);
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = INADDR_ANY;
    address.sin_port = htons(PORT);

    if (bind(server_fd, (struct sockaddr *)&address, sizeof(address)) == SOCKET_ERROR) {
        printf("Bind failed! Close old app.exe first.\n");
        return 1;
    }

    listen(server_fd, 5);
    printf("PocketGoal running at http://localhost:%d\n", PORT);

    while (1) {
        client_socket = accept(server_fd, (struct sockaddr *)&address, &addrlen);
        if (client_socket == INVALID_SOCKET) continue;

        memset(buffer, 0, BUFFER_SIZE);
        receive_full_request(client_socket, buffer, BUFFER_SIZE);

        if (strncmp(buffer, "GET / ", 6) == 0) {
            char *html = read_file("index.html");
            send_response(client_socket, "text/html", html);
            free(html);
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
        else if (strncmp(buffer, "POST /reset ", 12) == 0) {
            remove("plan.txt");
            remove("goals.txt");
            remove("history.txt");
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /setup ", 12) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            if (!body) {
                send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_EMPTY_BODY");
                closesocket(client_socket);
                continue;
            }
            body += 4;
            PlanState st;
            memset(&st, 0, sizeof(PlanState));

            char *sp = NULL;
            char *tok = strtok_s(body, "|", &sp);
            if (tok) snprintf(st.mode, sizeof(st.mode), "%s", tok);
            tok = strtok_s(NULL, "|", &sp);
            if (tok) st.balance = atof(tok);
            tok = strtok_s(NULL, "|", &sp);
            if (tok) st.monthly_income = atof(tok);
            tok = strtok_s(NULL, "|", &sp);
            if (tok) st.save_pct = atof(tok);

            if (!isfinite(st.balance) || st.balance < 0.0 || !isfinite(st.monthly_income) || st.monthly_income < 0.0) {
                send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_NEGATIVE_BALANCE");
                closesocket(client_socket);
                continue;
            }
            if (st.balance > MAX_AMOUNT_THB || st.monthly_income > MAX_AMOUNT_THB) {
                send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_AMOUNT_TOO_LARGE");
                closesocket(client_socket);
                continue;
            }
            if (strcmp(st.mode, "chill") == 0 && st.monthly_income <= 0.0) {
                send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_CHILL_REQUIRES_SALARY");
                closesocket(client_socket);
                continue;
            }
            if (!isfinite(st.save_pct) || st.save_pct < MIN_SAVE_PCT || st.save_pct > 100.0) {
                send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_INVALID_SAVE_PCT");
                closesocket(client_socket);
                continue;
            }

            time_t now = time(NULL);
            struct tm *t = localtime(&now);
            snprintf(st.current_date, sizeof(st.current_date), "%04d-%02d-%02d",
                     t->tm_year + 1900, t->tm_mon + 1, t->tm_mday);

            const char *err_code = NULL;
            while (st.goal_count < MAX_GOALS) {
                char *gname = strtok_s(NULL, "|", &sp);
                char *gprice = strtok_s(NULL, "|", &sp);
                char *gdl = strtok_s(NULL, "|\r\n", &sp);
                if (!gname && !gprice && !gdl) break;
                if (!gname || !gprice || !gdl) {
                    err_code = "ERR_MALFORMED_GOAL";
                    break;
                }

                double price_val = atof(gprice);
                if (!isfinite(price_val) || price_val <= 0.0) {
                    err_code = "ERR_INVALID_PRICE";
                    break;
                }
                if (price_val > MAX_AMOUNT_THB) {
                    err_code = "ERR_AMOUNT_TOO_LARGE";
                    break;
                }
                if (!is_valid_iso_date(gdl) || strcmp(gdl, st.current_date) < 0) {
                    err_code = "ERR_PAST_DATE";
                    break;
                }

                Goal *g = &st.goals[st.goal_count];
                sanitize_goal_name(gname, g->name, sizeof(g->name));
                if (strlen(g->name) == 0) {
                    err_code = "ERR_EMPTY_GOAL_NAME";
                    break;
                }
                g->price = price_val;
                snprintf(g->deadline, sizeof(g->deadline), "%s", gdl);
                g->saved = 0.0;
                g->delayed_days = 0;
                g->pending_delay = 0;
                st.goal_count++;
            }

            if (err_code != NULL) {
                send_response_status(client_socket, "400 Bad Request", "text/plain", err_code);
                closesocket(client_socket);
                continue;
            }
            if (st.goal_count == 0) {
                send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_NO_GOALS");
                closesocket(client_socket);
                continue;
            }

            clear_history();
            save_state(&st);
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /import ", 13) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            if (body) {
                body += 4;
                PlanState st;
                memset(&st, 0, sizeof(PlanState));
                strcpy(st.mode, "discipline");
                st.save_pct = MIN_SAVE_PCT;

                clear_history();

                char *saveptr = NULL;
                char *line = strtok_s(body, "\r\n", &saveptr);
                int first_line = 1;
                const char *err_code = NULL;

                while (line != NULL) {
                    if (first_line) {
                        first_line = 0;
                        sscanf(line, "%15[^|]|%lf|%lf|%lf|%31[^|]|%lf|%d",
                               st.mode, &st.balance, &st.monthly_income, &st.save_pct,
                               st.current_date, &st.spent_today, &st.days_passed);
                        if (!isfinite(st.balance) || st.balance < 0.0 ||
                            !isfinite(st.monthly_income) || st.monthly_income < 0.0 ||
                            !isfinite(st.spent_today) || st.spent_today < 0.0) {
                            err_code = "ERR_NEGATIVE_VALUE";
                            break;
                        }
                        if (st.balance > MAX_AMOUNT_THB || st.monthly_income > MAX_AMOUNT_THB || st.spent_today > MAX_AMOUNT_THB) {
                            err_code = "ERR_AMOUNT_TOO_LARGE";
                            break;
                        }
                        if (strcmp(st.mode, "chill") == 0 && st.monthly_income <= 0.0) {
                            err_code = "ERR_CHILL_REQUIRES_SALARY";
                            break;
                        }
                        if (st.save_pct < MIN_SAVE_PCT) st.save_pct = MIN_SAVE_PCT;
                        if (st.spent_today > 0.0) {
                            st.undo_stack[0] = st.spent_today;
                            st.undo_count = 1;
                        }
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
                            if (p_val > MAX_AMOUNT_THB || s_val > MAX_AMOUNT_THB) {
                                err_code = "ERR_AMOUNT_TOO_LARGE";
                                break;
                            }
                            if (!is_valid_iso_date(t_dl) || strcmp(t_dl, st.current_date) < 0) {
                                err_code = "ERR_PAST_DATE";
                                break;
                            }
                            Goal *g = &st.goals[st.goal_count];
                            sanitize_goal_name(t_name, g->name, sizeof(g->name));
                            g->price = p_val;
                            snprintf(g->deadline, sizeof(g->deadline), "%s", t_dl);
                            g->saved = s_val;
                            g->delayed_days = t_del ? atoi(t_del) : 0;
                            g->pending_delay = 0;
                            st.goal_count++;
                        }
                    } else if (strncmp(line, "HIST|", 5) == 0) {
                        char hdate[32];
                        double hspent, hlimit, hsaved;
                        int hover;
                        if (sscanf(line + 5, "%31[^|]|%lf|%lf|%lf|%d",
                                   hdate, &hspent, &hlimit, &hsaved, &hover) == 5) {
                            append_history(hdate, hspent, hlimit, hsaved, hover);
                        }
                    }
                    line = strtok_s(NULL, "\r\n", &saveptr);
                }

                if (err_code != NULL) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", err_code);
                    closesocket(client_socket);
                    continue;
                }

                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /editgoal ", 15) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                char *sp = NULL;
                char *t_idx = strtok_s(body, "|", &sp);
                char *t_name = strtok_s(NULL, "|", &sp);
                char *t_price = strtok_s(NULL, "|", &sp);
                char *t_dl = strtok_s(NULL, "|\r\n", &sp);

                if (!t_idx || !t_name || !t_price || !t_dl) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_MALFORMED_GOAL");
                    closesocket(client_socket);
                    continue;
                }
                int idx = atoi(t_idx);
                if (idx < 0 || idx >= st.goal_count) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_MALFORMED_GOAL");
                    closesocket(client_socket);
                    continue;
                }
                double price = atof(t_price);
                if (!isfinite(price) || price <= 0.0) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_INVALID_PRICE");
                    closesocket(client_socket);
                    continue;
                }
                if (price > MAX_AMOUNT_THB) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_AMOUNT_TOO_LARGE");
                    closesocket(client_socket);
                    continue;
                }
                if (!is_valid_iso_date(t_dl) || strcmp(t_dl, st.current_date) < 0) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_PAST_DATE");
                    closesocket(client_socket);
                    continue;
                }

                Goal *g = &st.goals[idx];
                sanitize_goal_name(t_name, g->name, sizeof(g->name));
                if (strlen(g->name) == 0) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_EMPTY_GOAL_NAME");
                    closesocket(client_socket);
                    continue;
                }
                g->price = price;
                if (g->saved > g->price) g->saved = g->price;
                snprintf(g->deadline, sizeof(g->deadline), "%s", t_dl);
                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /movegoal ", 15) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                int idx = 0, dir = 0;
                if (sscanf(body, "%d|%d", &idx, &dir) == 2) {
                    int target = idx + dir;
                    if (idx >= 0 && idx < st.goal_count && target >= 0 && target < st.goal_count) {
                        Goal tmp = st.goals[idx];
                        st.goals[idx] = st.goals[target];
                        st.goals[target] = tmp;
                        save_state(&st);
                    }
                }
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /buygoal ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                int idx = atoi(body);
                if (idx >= 0 && idx < st.goal_count) {
                    Goal *g = &st.goals[idx];
                    double cur_saved[MAX_GOALS];
                    const char *dl_ptrs[MAX_GOALS];
                    for (int i = 0; i < st.goal_count; i++) {
                        cur_saved[i] = st.goals[i].saved;
                        dl_ptrs[i] = st.goals[i].deadline;
                    }

                    int is_funded = (g->saved + 0.005 >= g->price);
                    int is_deadline_due = (strcmp(st.current_date, g->deadline) >= 0);
                    int is_safe_early = (idx > 0 && is_secondary_goal_safe_to_buy_now(&st, idx, st.balance - st.spent_today, cur_saved, dl_ptrs));

                    if (!is_funded || (!is_deadline_due && !is_safe_early)) {
                        send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_NOT_READY_TO_BUY");
                        closesocket(client_socket);
                        continue;
                    }

                    if (st.balance >= g->price - 0.005) {
                        st.balance -= g->price;
                        if (st.balance < 0.0) st.balance = 0.0;
                    }

                    for (int i = idx; i < st.goal_count - 1; i++) {
                        st.goals[i] = st.goals[i + 1];
                    }
                    st.goal_count--;
                    save_state(&st);
                }
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /delgoal ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                int idx = atoi(body);
                if (idx >= 0 && idx < st.goal_count) {
                    for (int i = idx; i < st.goal_count - 1; i++) {
                        st.goals[i] = st.goals[i + 1];
                    }
                    st.goal_count--;
                    save_state(&st);
                }
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /setmode ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                if (strncmp(body, "discipline", 10) == 0) {
                    strcpy(st.mode, "discipline");
                } else {
                    if (st.monthly_income <= 0.0) {
                        send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_CHILL_REQUIRES_SALARY");
                        closesocket(client_socket);
                        continue;
                    }
                    strcpy(st.mode, "chill");
                }
                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /resplit ", 14) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                st.save_pct = atof(body);
                if (st.save_pct < MIN_SAVE_PCT) st.save_pct = MIN_SAVE_PCT;
                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /spend ", 12) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                char *endptr = NULL;
                double spend_val = strtod(body, &endptr);
                if (endptr == body || !isfinite(spend_val) || spend_val <= 0.0) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_INVALID_SPEND");
                    closesocket(client_socket);
                    continue;
                }
                if (spend_val > MAX_AMOUNT_THB || (st.spent_today + spend_val) > MAX_AMOUNT_THB) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_AMOUNT_TOO_LARGE");
                    closesocket(client_socket);
                    continue;
                }
                st.spent_today += spend_val;
                if (st.undo_count < MAX_SPEND_HISTORY) {
                    st.undo_stack[st.undo_count++] = spend_val;
                }
                st.redo_count = 0;
                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /undospend ", 16) == 0) {
            PlanState st;
            if (load_state(&st)) {
                if (st.undo_count <= 0) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_NOTHING_TO_UNDO");
                    closesocket(client_socket);
                    continue;
                }
                double last = st.undo_stack[--st.undo_count];
                st.spent_today -= last;
                if (st.spent_today < 0.005) st.spent_today = 0.0;
                if (st.redo_count < MAX_SPEND_HISTORY) {
                    st.redo_stack[st.redo_count++] = last;
                }
                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /redospend ", 16) == 0) {
            PlanState st;
            if (load_state(&st)) {
                if (st.redo_count <= 0) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_NOTHING_TO_REDO");
                    closesocket(client_socket);
                    continue;
                }
                double val = st.redo_stack[--st.redo_count];
                st.spent_today += val;
                if (st.undo_count < MAX_SPEND_HISTORY) {
                    st.undo_stack[st.undo_count++] = val;
                }
                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /income ", 13) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            PlanState st;
            if (body && load_state(&st)) {
                body += 4;
                char *endptr = NULL;
                double inc_val = strtod(body, &endptr);
                if (endptr == body || !isfinite(inc_val) || inc_val <= 0.0) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_INVALID_INCOME");
                    closesocket(client_socket);
                    continue;
                }
                if (inc_val > MAX_AMOUNT_THB || (st.balance + inc_val) > MAX_AMOUNT_THB) {
                    send_response_status(client_socket, "400 Bad Request", "text/plain", "ERR_AMOUNT_TOO_LARGE");
                    closesocket(client_socket);
                    continue;
                }
                st.balance += inc_val;
                save_state(&st);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /newday ", 13) == 0) {
            PlanState st;
            if (load_state(&st) && st.goal_count > 0) {
                double daily_100, daily_save, daily_spend, eff_cap, spend_cushion;
                int days_left, paydays_left, req_save_pct, pending_delay, preview_disc_pct, days_to_payday;
                char overall_status[64];

                compute_daily_metrics(&st, &daily_100, &daily_save, &daily_spend, &eff_cap,
                                      &days_left, &paydays_left, &req_save_pct, &pending_delay,
                                      &preview_disc_pct, &spend_cushion, &days_to_payday,
                                      overall_status, sizeof(overall_status));

                if (days_left > 0) {
                    int overspent_flag = (st.spent_today > eff_cap + 0.005) ? 1 : 0;
                    double overspent_amt = overspent_flag ? (st.spent_today - eff_cap) : 0.0;

                    double lockable_pool = (st.balance < daily_100) ? ((st.balance > 0.0) ? st.balance : 0.0) : daily_100;
                    double available_for_goals = lockable_pool - st.spent_today;
                    if (available_for_goals < 0.0) available_for_goals = 0.0;

                    double rem_save = available_for_goals;
                    for (int i = 0; i < st.goal_count; i++) {
                        double need = st.goals[i].price - st.goals[i].saved;
                        if (need > 0.0 && rem_save > 0.0) {
                            double add = (rem_save >= need) ? need : rem_save;
                            st.goals[i].saved += add;
                            rem_save -= add;
                        }
                    }
                    double actual_saved_today = available_for_goals - rem_save;

                    st.balance -= (st.spent_today + actual_saved_today);
                    if (!overspent_flag && st.balance < 0.0 && st.balance > -0.005) st.balance = 0.0;

                    append_history(st.current_date, st.spent_today, eff_cap, actual_saved_today, overspent_flag);

                    char next_date[32];
                    add_days_to_date(st.current_date, 1, next_date, sizeof(next_date));
                    snprintf(st.current_date, sizeof(st.current_date), "%s", next_date);
                    st.days_passed += 1;
                    st.spent_today = 0.0;
                    st.undo_count = 0;
                    st.redo_count = 0;

                    char max_dl[32];
                    get_latest_deadline(&st, max_dl, sizeof(max_dl));
                    if (st.monthly_income > 0.0 && is_month_end(st.current_date) && strcmp(st.current_date, max_dl) < 0) {
                        st.balance += st.monthly_income;
                    }

                    double cur_saved[MAX_GOALS];
                    const char *dl_ptrs[MAX_GOALS];
                    for (int i = 0; i < st.goal_count; i++) {
                        cur_saved[i] = st.goals[i].saved;
                        dl_ptrs[i] = st.goals[i].deadline;
                    }

                    if (overspent_flag) {
                        if (strcmp(st.mode, "discipline") == 0) {
                            int days_left_tom = count_days_between_dates(st.current_date, max_dl);
                            int paydays_tom = (days_left_tom > 0) ? count_paydays_before_deadline(st.current_date, max_dl) : 0;
                            double proj_cash_tom = st.balance + (st.monthly_income * (double)paydays_tom);

                            int new_disc_pct = compute_discipline_next_save_pct(&st, st.current_date, st.balance, cur_saved,
                                                                                dl_ptrs, overspent_amt, proj_cash_tom, days_left_tom);
                            if (new_disc_pct <= 100) {
                                st.save_pct = (double)new_disc_pct;
                            } else {
                                st.save_pct = 100.0;
                                int min_delay = find_minimum_delay_days(&st, st.current_date, st.balance, cur_saved, dl_ptrs, 100.0);
                                if (min_delay > 0) {
                                    for (int i = 0; i < st.goal_count; i++) {
                                        if (st.goals[i].saved + 0.005 < st.goals[i].price) {
                                            char shifted[32];
                                            add_days_to_date(st.goals[i].deadline, min_delay, shifted, sizeof(shifted));
                                            snprintf(st.goals[i].deadline, sizeof(st.goals[i].deadline), "%s", shifted);
                                            st.goals[i].delayed_days += min_delay;
                                        }
                                    }
                                }
                            }
                        } else {
                            int min_delay = find_minimum_delay_days(&st, st.current_date, st.balance, cur_saved, dl_ptrs, st.save_pct);
                            if (min_delay > 0) {
                                for (int i = 0; i < st.goal_count; i++) {
                                    if (st.goals[i].saved + 0.005 < st.goals[i].price) {
                                        char shifted[32];
                                        add_days_to_date(st.goals[i].deadline, min_delay, shifted, sizeof(shifted));
                                        snprintf(st.goals[i].deadline, sizeof(st.goals[i].deadline), "%s", shifted);
                                        st.goals[i].delayed_days += min_delay;
                                    }
                                }
                            }
                        }
                    }

                    save_state(&st);
                }
            }
            send_response(client_socket, "text/plain", "OK");
        }

        closesocket(client_socket);
    }

    closesocket(server_fd);
    WSACleanup();
    return 0;
}