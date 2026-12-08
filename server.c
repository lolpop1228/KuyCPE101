#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <winsock2.h>
#include <ws2tcpip.h>

#pragma comment(lib, "ws2_32.lib")

#define PORT 8080
#define BUFFER_SIZE 16384
#define SIM_TRIALS 10000
#define MAX_HISTORY 365

int days_until(const char *target_date) {
    int y, m, d;
    if (sscanf(target_date, "%d-%d-%d", &y, &m, &d) != 3) return 30;

    time_t now = time(NULL);
    struct tm *today = localtime(&now);
    today->tm_hour = 0; today->tm_min = 0; today->tm_sec = 0;
    time_t start_sec = mktime(today);

    struct tm target = {0};
    target.tm_year = y - 1900;
    target.tm_mon = m - 1;
    target.tm_mday = d;
    time_t end_sec = mktime(&target);

    double diff = difftime(end_sec, start_sec) / (60 * 60 * 24);
    int days = (int)(diff + 0.5);
    return (days < 1) ? 1 : days;
}

// Convert "days from today" into a YYYY-MM-DD calendar string
void date_after_days(int add_days, char *out_buf, size_t buf_size) {
    time_t now = time(NULL);
    struct tm *t = localtime(&now);
    t->tm_hour = 12; t->tm_min = 0; t->tm_sec = 0;
    t->tm_mday += add_days;
    mktime(t);
    strftime(out_buf, buf_size, "%b %d, %Y", t);
}

int cmp_int(const void *a, const void *b) {
    return (*(int*)a - *(int*)b);
}

void append_spend_history(double spent) {
    FILE *f = fopen("spend_history.txt", "a");
    if (f) {
        fprintf(f, "%.2f\n", spent);
        fclose(f);
    }
}

void clear_spend_history() {
    FILE *f = fopen("spend_history.txt", "w");
    if (f) fclose(f);
}

int load_spend_history(double *arr, int max_count) {
    FILE *f = fopen("spend_history.txt", "r");
    if (!f) return 0;
    int count = 0;
    while (count < max_count && fscanf(f, "%lf", &arr[count]) == 1) {
        count++;
    }
    fclose(f);
    return count;
}

// Run 10,000 Monte Carlo simulations based on real spending history
void run_forecast(double current_balance, double goal_price, double daily_income,
                  int days_left, double spent_today,
                  double *out_prob_pct, char *out_p95_date, size_t date_buf_size) {
    if (current_balance >= goal_price) {
        *out_prob_pct = 100.0;
        snprintf(out_p95_date, date_buf_size, "Already Reached!");
        return;
    }

    double history[MAX_HISTORY];
    int hist_count = load_spend_history(history, MAX_HISTORY);

    // If no completed days yet, bootstrap from today's spend (or 50% of daily income)
    if (hist_count == 0) {
        history[0] = (spent_today > 0.0) ? spent_today : (daily_income * 0.5);
        hist_count = 1;
    }

    int *finish_days = (int*)malloc(sizeof(int) * SIM_TRIALS);
    int hit_deadline_count = 0;
    int never_finished_count = 0;
    const int MAX_SIM_DAYS = 1825; // 5-year cap for unreachable goals

    for (int i = 0; i < SIM_TRIALS; i++) {
        double sim_bal = current_balance;
        int day = 0;

        // Account for remainder of today if user already logged spending today
        if (spent_today > 0.0) {
            day = 1;
            // Balance already had spent_today subtracted; check if reached
            if (sim_bal >= goal_price) {
                finish_days[i] = 0;
                hit_deadline_count++;
                continue;
            }
        }

        while (sim_bal < goal_price && day < MAX_SIM_DAYS) {
            day++;
            // Pick a random past day's spend + small natural variance (-10% to +10%)
            double sample = history[rand() % hist_count];
            double jitter = 0.90 + ((double)rand() / RAND_MAX) * 0.20;
            double sim_spend = sample * jitter;

            sim_bal += (daily_income - sim_spend);
        }

        finish_days[i] = day;
        if (day <= days_left) {
            hit_deadline_count++;
        }
        if (day >= MAX_SIM_DAYS) {
            never_finished_count++;
        }
    }

    *out_prob_pct = ((double)hit_deadline_count / (double)SIM_TRIALS) * 100.0;

    qsort(finish_days, SIM_TRIALS, sizeof(int), cmp_int);
    int p95_days = finish_days[(int)(SIM_TRIALS * 0.95)];

    if (never_finished_count > SIM_TRIALS * 0.10 || p95_days >= MAX_SIM_DAYS) {
        snprintf(out_p95_date, date_buf_size, "Unlikely (Spending >= Income)");
    } else {
        date_after_days(p95_days, out_p95_date, date_buf_size);
    }

    free(finish_days);
}

void send_response(SOCKET client_socket, const char *content_type, const char *body) {
    char header[512];
    snprintf(header, sizeof(header),
             "HTTP/1.1 200 OK\r\n"
             "Content-Type: %s\r\n"
             "Content-Length: %zu\r\n"
             "Cache-Control: no-store\r\n"
             "Connection: close\r\n\r\n",
             content_type, strlen(body));
    send(client_socket, header, (int)strlen(header), 0);
    send(client_socket, body, (int)strlen(body), 0);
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

void save_plan(const char *item, double monthly_income, double current_balance,
               double goal_price, const char *deadline, int days_left,
               double spent_today, double rollover_bonus,
               double total_saved_past, int days_passed) {
    if (days_left < 1) days_left = 1;

    double amount_needed = goal_price - current_balance;
    if (amount_needed < 0.0) amount_needed = 0.0;
    double need_to_save_daily = amount_needed / (double)days_left;

    double daily_income = monthly_income / 30.0;
    double base_can_spend = daily_income - need_to_save_daily;
    double can_spend_today = base_can_spend + rollover_bonus;
    double remaining_today = can_spend_today - spent_today;

    int min_realistic_days = -1;
    if (amount_needed == 0.0) {
        min_realistic_days = 0;
    } else if (daily_income > 0.0) {
        min_realistic_days = (int)ceil(amount_needed / daily_income);
    }

    // Run 10,000 simulated futures
    double deadline_prob = 0.0;
    char almost_certain_date[64];
    run_forecast(current_balance, goal_price, daily_income, days_left, spent_today,
                 &deadline_prob, almost_certain_date, sizeof(almost_certain_date));

    const char *status = "ON_TRACK";
    if (current_balance >= goal_price) {
        status = "GOAL_REACHED";
    } else if (can_spend_today < 0.0 || (monthly_income <= 0.0 && current_balance < goal_price)) {
        status = "CANT_AFFORD";
    } else if (spent_today > can_spend_today) {
        status = "OVERSPENT_TODAY";
    }

    FILE *f = fopen("plan.txt", "w");
    if (f) {
        // 17 fields: ...|status|deadline_prob|almost_certain_date
        fprintf(f, "%s|%.2f|%.2f|%.2f|%s|%d|%.2f|%.2f|%.2f|%.2f|%.2f|%.2f|%d|%d|%s|%.1f|%s\n",
                item, monthly_income, current_balance, goal_price, deadline,
                days_left, need_to_save_daily, can_spend_today, spent_today,
                remaining_today, rollover_bonus, total_saved_past, days_passed,
                min_realistic_days, status, deadline_prob, almost_certain_date);
        fclose(f);
    }
}

int main() {
    srand((unsigned int)time(NULL));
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
    printf("PocketGoal + 10,000-Sim Forecast Server running at http://localhost:%d\n", PORT);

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
        else if (strncmp(buffer, "POST /setup ", 12) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            if (body) {
                body += 4;
                char item[128], deadline[32];
                double income, balance, price;
                if (sscanf(body, "%127[^|]|%lf|%lf|%lf|%31s",
                           item, &income, &balance, &price, deadline) == 5) {
                    clear_spend_history();
                    int days_left = days_until(deadline);
                    save_plan(item, income, balance, price, deadline, days_left, 0.0, 0.0, 0.0, 0);
                }
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /spend ", 12) == 0) {
            char *body = strstr(buffer, "\r\n\r\n");
            if (body) {
                body += 4;
                double amount = 0;
                sscanf(body, "%lf", &amount);

                char *existing = read_file("plan.txt");
                char item[128], deadline[32], status[64], p95_date[64];
                int days_left, days_passed, min_days;
                double income, balance, price, need_save, can_spend, spent_today, rem_today, rollover, total_saved_past, prob;

                if (sscanf(existing, "%127[^|]|%lf|%lf|%lf|%31[^|]|%d|%lf|%lf|%lf|%lf|%lf|%lf|%d|%d|%63[^|]|%lf|%63[^\n]",
                           item, &income, &balance, &price, deadline,
                           &days_left, &need_save, &can_spend, &spent_today,
                           &rem_today, &rollover, &total_saved_past, &days_passed, &min_days,
                           status, &prob, p95_date) == 17) {
                    balance -= amount;
                    if (balance < 0.0) balance = 0.0;
                    spent_today += amount;
                    save_plan(item, income, balance, price, deadline, days_left, spent_today, rollover, total_saved_past, days_passed);
                }
                free(existing);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /newday ", 13) == 0) {
            char *existing = read_file("plan.txt");
            char item[128], deadline[32], status[64], p95_date[64];
            int days_left, days_passed, min_days;
            double income, balance, price, need_save, can_spend, spent_today, rem_today, rollover, total_saved_past, prob;

            if (sscanf(existing, "%127[^|]|%lf|%lf|%lf|%31[^|]|%d|%lf|%lf|%lf|%lf|%lf|%lf|%d|%d|%63[^|]|%lf|%63[^\n]",
                       item, &income, &balance, &price, deadline,
                       &days_left, &need_save, &can_spend, &spent_today,
                       &rem_today, &rollover, &total_saved_past, &days_passed, &min_days,
                       status, &prob, p95_date) == 17) {
                // Record today's real spending into history for Monte Carlo simulation
                append_spend_history(spent_today);

                double daily_income = income / 30.0;
                double saved_that_day = daily_income - spent_today;
                total_saved_past += saved_that_day;
                days_passed += 1;

                double unspent_today = can_spend - spent_today;
                if (days_left > 1) days_left -= 1;
                balance += daily_income;

                save_plan(item, income, balance, price, deadline, days_left, 0.0, unspent_today, total_saved_past, days_passed);
            }
            free(existing);
            send_response(client_socket, "text/plain", "OK");
        }

        closesocket(client_socket);
    }

    closesocket(server_fd);
    WSACleanup();
    return 0;
}