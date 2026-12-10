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

int count_days_between(time_t start_sec, const char *target_date) {
    int y, m, d;
    if (sscanf(target_date, "%d-%d-%d", &y, &m, &d) != 3) {
        return 7;
    }

    struct tm target = {0};
    target.tm_year = y - 1900;
    target.tm_mon = m - 1;
    target.tm_mday = d;
    target.tm_hour = 12;
    time_t end_sec = mktime(&target);

    double diff = difftime(end_sec, start_sec) / (60 * 60 * 24);
    int total_days = (int)(diff + 0.5);
    if (total_days < 1) total_days = 1;
    return total_days;
}

void send_response(SOCKET client_socket, const char *content_type, const char *body) {
    char header[512];
    snprintf(header, sizeof(header),
             "HTTP/1.1 200 OK\r\n"
             "Content-Type: %s; charset=UTF-8\r\n"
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

void save_plan(const char *item, double current_balance, double goal_price,
               double save_pct, const char *deadline, int days_left,
               double spent_today, double goal_saved_so_far, int days_passed) {
    if (days_left < 0) days_left = 0;
    if (save_pct < 0.0) save_pct = 0.0;
    if (save_pct > 100.0) save_pct = 100.0;
    double spend_pct = 100.0 - save_pct;

    // 100% Daily Pool = Current Balance divided across remaining days
    double daily_total_100 = (days_left > 0) ? (current_balance / (double)days_left) : current_balance;

    // Split 100% into Save% and Spend%
    double daily_save_target = daily_total_100 * (save_pct / 100.0);
    double daily_spend_limit = daily_total_100 * (spend_pct / 100.0);

    // Remaining spend allowance today
    double left_to_spend_today = daily_spend_limit - spent_today;

    // Projected total saved by deadline = already locked savings + future daily_save_target * days_left
    double projected_goal_fund = goal_saved_so_far + (daily_save_target * (double)days_left);

    // Minimum Save% required from current_balance to hit remaining goal gap
    double remaining_goal_needed = goal_price - goal_saved_so_far;
    if (remaining_goal_needed < 0.0) remaining_goal_needed = 0.0;
    double required_save_pct = (current_balance > 0.0)
        ? ((remaining_goal_needed / current_balance) * 100.0)
        : 999.0;

    const char *status = "ON_TRACK";
    if (days_left == 0) {
        status = (goal_saved_so_far + current_balance + 0.005 >= goal_price) ? "GOAL_REACHED" : "CANT_AFFORD";
    } else if (current_balance + goal_saved_so_far + 0.005 < goal_price) {
        status = "CANT_AFFORD";
    } else if (projected_goal_fund + 0.005 < goal_price) {
        status = "SPLIT_TOO_LOW";
    } else if (spent_today > daily_spend_limit + 0.005) {
        status = "OVERSPENT_TODAY";
    }

    FILE *f = fopen("plan.txt", "w");
    if (f) {
        // 16 fields:
        // 1:item|2:balance|3:price|4:save_pct|5:spend_pct|6:deadline|7:days_left|8:daily_100|9:daily_save|10:daily_spend|11:spent_today|12:left_today|13:goal_saved|14:days_passed|15:req_save_pct|16:status
        fprintf(f, "%s|%.2f|%.2f|%.1f|%.1f|%s|%d|%.2f|%.2f|%.2f|%.2f|%.2f|%.2f|%d|%.1f|%s\n",
                item, current_balance, goal_price, save_pct, spend_pct, deadline,
                days_left, daily_total_100, daily_save_target, daily_spend_limit,
                spent_today, left_to_spend_today, goal_saved_so_far, days_passed,
                required_save_pct, status);
        fclose(f);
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
    printf("PocketGoal (Daily 100%% Save/Spend Split) running at http://localhost:%d\n", PORT);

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
                double balance, price, save_pct;
                if (sscanf(body, "%127[^|]|%lf|%lf|%lf|%31s",
                           item, &balance, &price, &save_pct, deadline) == 5) {
                    time_t now = time(NULL);
                    struct tm *t = localtime(&now);
                    t->tm_hour = 12;
                    time_t start_sec = mktime(t);

                    int days_left = count_days_between(start_sec, deadline);
                    save_plan(item, balance, price, save_pct, deadline, days_left, 0.0, 0.0, 0);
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
                char item[128], deadline[32], status[64];
                int days_left, days_passed;
                double balance, price, save_pct, spend_pct, daily_100, daily_save, daily_spend, spent_today, left_today, goal_saved, req_save_pct;

                if (sscanf(existing, "%127[^|]|%lf|%lf|%lf|%lf|%31[^|]|%d|%lf|%lf|%lf|%lf|%lf|%lf|%d|%lf|%63[^\n]",
                           item, &balance, &price, &save_pct, &spend_pct, deadline,
                           &days_left, &daily_100, &daily_save, &daily_spend,
                           &spent_today, &left_today, &goal_saved, &days_passed,
                           &req_save_pct, status) == 16) {
                    // Spending today reduces today's remaining spendable balance
                    spent_today += amount;
                    save_plan(item, balance, price, save_pct, deadline, days_left, spent_today, goal_saved, days_passed);
                }
                free(existing);
            }
            send_response(client_socket, "text/plain", "OK");
        }
        else if (strncmp(buffer, "POST /newday ", 13) == 0) {
            char *existing = read_file("plan.txt");
            char item[128], deadline[32], status[64];
            int days_left, days_passed;
            double balance, price, save_pct, spend_pct, daily_100, daily_save, daily_spend, spent_today, left_today, goal_saved, req_save_pct;

            if (sscanf(existing, "%127[^|]|%lf|%lf|%lf|%lf|%31[^|]|%d|%lf|%lf|%lf|%lf|%lf|%lf|%d|%lf|%63[^\n]",
                       item, &balance, &price, &save_pct, &spend_pct, deadline,
                       &days_left, &daily_100, &daily_save, &daily_spend,
                       &spent_today, &left_today, &goal_saved, &days_passed,
                       &req_save_pct, status) == 16) {
                if (days_left > 0) {
                    // Lock today's actual unspent portion of the daily budget into Goal Saved!
                    // (If you spent less than daily_spend, the extra also goes to savings; if you overspent, savings shrinks)
                    double saved_today = daily_100 - spent_today;
                    goal_saved += saved_today;
                    balance -= daily_100;
                    if (balance < 0.0) balance = 0.0;

                    days_passed += 1;
                    days_left -= 1;
                    save_plan(item, balance, price, save_pct, deadline, days_left, 0.0, goal_saved, days_passed);
                }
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