# 使用轻量 Node.js 运行时，适合常驻监控进程。
FROM node:20-alpine

# 容器内应用工作目录。
WORKDIR /app

# 先安装生产依赖，提升镜像层缓存命中率。
COPY package*.json ./
RUN npm install --omit=dev

# 复制项目源码与配置。
COPY . .

# 启动监控程序。
CMD ["npm", "start"]
